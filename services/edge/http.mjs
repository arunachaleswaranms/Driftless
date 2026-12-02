import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { Duplex } from 'node:stream';

export const HEADER_BYTES = 8192;
export const STREAM_WATERMARK = 16 * 1024;
const DELIMITER = Buffer.from('\r\n\r\n');
const FIELD = /^([!#$%&'*+.^_`|~0-9a-z-]+):[ \t]*([\t\x20-\x7e]*)$/i;
const REQUEST_LINE = /^(GET|HEAD) (\/[\x21-\x7e]*) HTTP\/1\.1$/;
const RESPONSE_LINE = /^HTTP\/1\.1 ([1-5][0-9]{2}) [\x20-\x7e]*$/;
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

// A connection retains at most one fixed header buffer plus one bounded tail.
// Scan only the newly copied bytes and the three-byte overlap.
export function readHead(socket) {
  return new Promise((resolve) => {
    const storage = Buffer.alloc(HEADER_BYTES);
    let used = 0;
    function finish(result) {
      socket.pause();
      socket.off('data', read);
      socket.off('close', closed);
      socket.off('end', closed);
      resolve(result);
    }
    function closed() {
      finish({ error: 'close' });
    }
    function read(chunk) {
      const retained = Math.min(HEADER_BYTES - used, chunk.length);
      chunk.copy(storage, used, 0, retained);
      const start = Math.max(0, used - DELIMITER.length + 1);
      const end = used + retained;
      const found = storage.subarray(0, end).indexOf(DELIMITER, start);
      if (found !== -1) {
        const boundary = found + DELIMITER.length;
        const tail = boundary - used;
        if (chunk.length - tail > STREAM_WATERMARK) {
          finish({ error: 'tail' });
        } else {
          finish({ head: storage.subarray(0, boundary), tail: Buffer.from(chunk.subarray(tail)) });
        }
      } else if (end === HEADER_BYTES) {
        finish({ error: 'size' });
      } else {
        used = end;
      }
    }
    if (socket.destroyed || socket.readableEnded) {
      closed();
      return;
    }
    socket.on('data', read);
    socket.once('end', closed);
    socket.once('close', closed);
    socket.resume();
  });
}

function strictFields(lines) {
  if (lines.length > 128) return undefined;
  const raw = [];
  const fields = new Map();
  for (const line of lines) {
    const match = FIELD.exec(line);
    if (!match) return undefined;
    const [, name, value] = match;
    const lower = name.toLowerCase();
    const clean = value.replace(/[ \t]+$/, '');
    raw.push(name, clean);
    const values = fields.get(lower);
    if (values) values.push(clean);
    else fields.set(lower, [clean]);
  }
  return { raw, fields };
}

const PARSED = new WeakMap();
const parser = createServer({ maxHeaderSize: HEADER_BYTES, headersTimeout: 0, requestTimeout: 0 });
parser.maxHeadersCount = 128;

function parsed(request, socket) {
  PARSED.get(socket)?.(request);
}
parser.on('request', (request) => parsed(request, request.socket));
parser.on('upgrade', parsed);
parser.on('clientError', (_error, socket) => socket.destroy());

function parseWithNode(bytes) {
  return new Promise((resolve) => {
    // Node documents injection of a Duplex into an HTTP server. The parser
    // receives the original bounded bytes and never owns the TLS transport.
    const input = new Duplex({
      read() {
        this.push(bytes);
        this.push(null);
      },
      write(_chunk, _encoding, callback) {
        callback();
      },
    });
    PARSED.set(input, (request) => {
      resolve(request);
      input.destroy();
    });
    input.on('error', () => input.destroy());
    input.once('close', () => resolve(undefined));
    parser.emit('connection', input);
  });
}

export async function requestHead(bytes) {
  const [first, ...lines] = bytes.subarray(0, -4).toString('latin1').split('\r\n');
  const line = REQUEST_LINE.exec(first);
  const headers = strictFields(lines);
  if (!line || !headers) return undefined;
  const [, method, target] = line;
  if (
    /[#\\]/.test(target) ||
    target.startsWith('//') ||
    headers.fields.has('transfer-encoding') ||
    headers.fields.has('expect') ||
    (headers.fields.has('content-length') && one(headers.fields, 'content-length') !== '0')
  ) {
    return undefined;
  }
  const request = await parseWithNode(bytes);
  if (
    !request ||
    request.method !== method ||
    request.url !== target ||
    request.httpVersion !== '1.1' ||
    request.rawHeaders.length !== headers.raw.length ||
    !request.rawHeaders.every((value, i) => value === headers.raw[i])
  ) {
    return undefined;
  }
  return { method, target, fields: headers.fields };
}

export function responseHead(bytes) {
  const [first, ...lines] = bytes.subarray(0, -4).toString('latin1').split('\r\n');
  const line = RESPONSE_LINE.exec(first);
  const headers = strictFields(lines);
  if (!line || !headers) return undefined;
  return { status: Number(line[1]), fields: headers.fields };
}

export function one(fields, name) {
  const values = fields.get(name);
  return values?.length === 1 ? values[0] : undefined;
}

function hasUpgrade(fields) {
  return (
    one(fields, 'upgrade')?.toLowerCase() === 'websocket' &&
    one(fields, 'connection')
      ?.split(',')
      .map((token) => token.trim().toLowerCase())
      .every((token, _, tokens) => token === 'upgrade' && tokens.length === 1)
  );
}

export function websocketKey(request) {
  const { fields } = request;
  const key = one(fields, 'sec-websocket-key');
  if (
    request.method !== 'GET' ||
    !hasUpgrade(fields) ||
    fields.has('content-length') ||
    fields.has('sec-websocket-protocol') ||
    (fields.get('sec-websocket-extensions')?.length ?? 0) > 1 ||
    one(fields, 'sec-websocket-version') !== '13' ||
    !key ||
    !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
    Buffer.from(key, 'base64').toString('base64') !== key
  ) {
    return undefined;
  }
  return key;
}

export function websocketAccept(key) {
  return createHash('sha1')
    .update(key + WEBSOCKET_GUID, 'ascii')
    .digest('base64');
}

function serialized(lines) {
  const bytes = Buffer.from(lines.join('\r\n') + '\r\n\r\n', 'ascii');
  return bytes.length <= HEADER_BYTES ? bytes : undefined;
}

export function upstreamRequest(host, origin, key, source) {
  return serialized([
    'GET /v2/signaling HTTP/1.1',
    `Host: ${host}`,
    `Origin: ${origin}`,
    'Connection: Upgrade',
    'Upgrade: websocket',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
    `Driftless-Client-Address: ${source}`,
  ]);
}

export function validUpgrade(response, accept) {
  if (!response || response.status !== 101) return false;
  const { fields } = response;
  return fields.size === 3 && hasUpgrade(fields) && one(fields, 'sec-websocket-accept') === accept;
}

export function downstreamUpgrade(accept) {
  return serialized([
    'HTTP/1.1 101 Switching Protocols',
    'Connection: Upgrade',
    'Upgrade: websocket',
    `Sec-WebSocket-Accept: ${accept}`,
  ]);
}

const STATUS = new Map([
  [200, 'OK'],
  [400, 'Bad Request'],
  [403, 'Forbidden'],
  [404, 'Not Found'],
  [405, 'Method Not Allowed'],
  [426, 'Upgrade Required'],
  [431, 'Request Header Fields Too Large'],
  [502, 'Bad Gateway'],
  [503, 'Service Unavailable'],
]);

export function httpReply(status, length = 0, headers = []) {
  return Buffer.from(
    [
      `HTTP/1.1 ${status} ${STATUS.get(status)}`,
      'Connection: close',
      `Content-Length: ${length}`,
      ...headers,
    ].join('\r\n') + '\r\n\r\n',
    'ascii',
  );
}

export const HEALTH_REQUEST = Buffer.from(
  'HEAD /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n',
  'ascii',
);
