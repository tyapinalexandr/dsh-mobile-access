/**
 * Local-network listener for the mobile-access bundle.
 *
 * The harness web server binds exactly one concrete address (loopback in the
 * Desktop profile) and its config refuses a wildcard, so a phone on the same
 * Wi-Fi has nothing to dial. This module owns a second HTTP listener on this
 * machine's local-network address and forwards to the harness listener.
 *
 * The original `Host` header is what the hop has to preserve: Connection's
 * browser-trust fence and the Token provider's cookie audience both key on the
 * authority the browser dialled, so the upstream must see `192.168.1.5:8080`,
 * never `127.0.0.1:<port>`. HTTP requests are forwarded with that header
 * untouched and no body buffered, in the form Node already parsed them
 * (lowercased names, repeated headers joined); upgrades re-serialize the
 * request line and the raw headers, so the upstream parses the same authority.
 *
 * WebSocket upgrades are tunnelled byte for byte instead of being replayed as
 * HTTP. The upstream refuses a bad upgrade by writing a status line and closing
 * the socket, and a transparent pipe forwards that answer unchanged.
 *
 * The listener grants nothing on its own: every request still reaches the same
 * fence and the same cookie check as a loopback one.
 */

import { Agent, createServer, request as sendRequest } from 'node:http'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'

/**
 * Whether an address belongs to the local network a phone can share.
 *
 * Only the RFC 1918 ranges qualify. Tailscale's 100.64/10 and link-local
 * 169.254/16 do not: the tailnet has its own publication, and link-local needs
 * a zone id no link can carry.
 * @param address - IPv4 address text.
 */
export function isPrivateIPv4 (address) {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)) return false
  const octets = address.split('.').map((part) => Number.parseInt(part, 10))
  if (!octets.every((octet) => octet <= 255)) return false
  const [first, second] = octets
  return first === 10
    || (first === 192 && second === 168)
    || (first === 172 && second >= 16 && second <= 31)
}

/**
 * Pick the address a phone on this network should dial.
 *
 * The Wi-Fi interface is preferred: a Mac often holds several private addresses
 * at once (bridged virtual machines, USB adapters), and `en0` is the one the
 * phone normally shares a network with. Order otherwise follows the OS.
 * @returns the address, or undefined when this machine is on no such network.
 */
export function detectLanAddress () {
  const found = []
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    for (const address of addresses ?? []) {
      const family = typeof address.family === 'string' ? address.family : `IPv${String(address.family)}`
      if (address.internal || family !== 'IPv4' || !isPrivateIPv4(address.address)) continue
      found.push({ name, address: address.address })
    }
  }
  const preferred = found.find((candidate) => candidate.name === 'en0') ?? found[0]
  return preferred?.address
}

/**
 * Re-serialize a request head exactly as received, so the upstream parses the
 * same bytes the browser sent.
 * @param request - the `upgrade` request Node already parsed.
 * @returns the request line and raw headers, terminated by a blank line.
 */
function requestHead (request) {
  const lines = [`${request.method ?? 'GET'} ${request.url ?? '/'} HTTP/1.1`]
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    lines.push(`${request.rawHeaders[index]}: ${request.rawHeaders[index + 1]}`)
  }
  return `${lines.join('\r\n')}\r\n\r\n`
}

/**
 * Listen on `address:port` and forward everything to the harness web server.
 *
 * @param options.address - IPv4 literal to bind, so the listener is reachable
 *   from this network and from nowhere else.
 * @param options.port - TCP port to bind on that address.
 * @param options.upstream - host and port of the harness web server; the host is
 *   the address it actually bound, dialled as a literal.
 * @returns the port actually bound (the OS picks one when `port` is `0`), the
 *   origin a phone dials, and a `close` that drops the listener and every
 *   connection it forwarded.
 */
export async function createLanBridge ({ address, port, upstream }) {
  const sockets = new Set()
  // One keep-alive agent makes the extra hop cheap; `close` disposes it.
  const agent = new Agent({ keepAlive: true })

  const track = (socket) => {
    sockets.add(socket)
    socket.once('close', () => { sockets.delete(socket) })
  }

  const forward = (request, response) => {
    // Track the browser side: draining it is what makes `close` immediate.
    track(request.socket)
    const outbound = sendRequest({
      host: upstream.host,
      port: upstream.port,
      method: request.method,
      path: request.url,
      // Verbatim, `host` included: that header is the whole point of the hop.
      headers: request.headers,
      agent,
    })
    outbound.on('response', (answer) => {
      const status = answer.statusCode ?? 502
      // The raw form keeps repeated `set-cookie` values in one write.
      if (answer.statusMessage) response.writeHead(status, answer.statusMessage, answer.rawHeaders)
      else response.writeHead(status, answer.rawHeaders)
      answer.pipe(response)
    })
    outbound.on('error', () => {
      if (response.headersSent) {
        response.destroy()
        return
      }
      response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      response.end('mobile access: the local web server did not answer\n')
    })
    // A phone that walks away must not leave the forwarded request running.
    response.on('close', () => {
      if (!response.writableFinished) outbound.destroy()
    })
    request.on('error', () => { outbound.destroy() })
    request.pipe(outbound)
  }

  const tunnel = (request, socket, head) => {
    track(socket)
    const outbound = connect({ host: upstream.host, port: upstream.port })
    track(outbound)
    socket.on('error', () => {
      socket.destroy()
      outbound.destroy()
    })
    // A phone that hangs up before the upstream answers leaves a connecting
    // socket behind; closing it stops the tunnel from ever starting.
    socket.on('close', () => { outbound.destroy() })
    outbound.on('error', () => { socket.destroy() })
    outbound.on('connect', () => {
      outbound.write(requestHead(request))
      // Bytes parsed past the request head already belong to the tunnel.
      if (head.length > 0) outbound.write(head)
      outbound.pipe(socket)
      socket.pipe(outbound)
    })
  }

  const server = createServer(forward)
  server.on('upgrade', tunnel)
  // Every incoming socket is tracked, including one that has not sent its
  // request yet: `server.close` only resolves once all connections are gone, and
  // a phone that connects and then stalls must not hold deactivation open.
  server.on('connection', track)

  try {
    await new Promise((resolve, reject) => {
      const failed = (error) => {
        server.removeListener('listening', ready)
        reject(error)
      }
      const ready = () => {
        server.removeListener('error', failed)
        resolve()
      }
      server.once('error', failed)
      server.once('listening', ready)
      server.listen(port, address)
    })
  } catch (cause) {
    agent.destroy()
    server.close(() => {})
    throw cause
  }

  return {
    port: server.address().port,
    origin: `http://${address}:${String(server.address().port)}`,
    async close () {
      for (const socket of [...sockets]) socket.destroy()
      sockets.clear()
      agent.destroy()
      await new Promise((resolve) => { server.close(() => { resolve() }) })
    },
  }
}
