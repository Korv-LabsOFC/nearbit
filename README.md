# Nearbit


Nearbit is a lightweight real-time messaging application designed for devices connected to the same local network.

The project focuses on simple LAN communication, real-time messaging, responsive interfaces, and learning how networking technologies such as HTTP, TCP, WebSockets, and local IP addressing work in practice.

## Goals

Nearbit aims to provide:

* Real-time messaging over a local network
* Communication without requiring an external cloud service
* Responsive interfaces for desktop and mobile devices
* Simple device access through a local IP address
* A clear and documented communication protocol
* A lightweight architecture built with standard web technologies

## Architecture

```text
Mobile / Desktop Client
        |
        | HTTP
        v
Nearbit Server
        |
        | WebSocket
        v
Connected Clients
```

The Nearbit server runs on one device in the local network.

Other devices access the application through the server's local IP address.

Example:

```text
http://192.168.1.50:5050
```

After loading the interface, clients communicate through WebSocket connections.

## Technology Stack

### Backend

* Node.js
* Express
* ws
* Native Node.js HTTP server

### Frontend

* HTML
* CSS
* Vanilla JavaScript
* WebSocket API

### Networking

* HTTP
* TCP
* WebSocket
* LAN communication

## Project Structure

```text
nearbit/
├── .github/
│   ├── dependabot.yml
│   └── workflows/
│       └── test.yml
├── docs/
│   ├── ARCHITECTURE.md
│   ├── PROTOCOL.md
│   └── ROADMAP.md
├── public/
│   ├── css/
│   │   ├── components.css
│   │   ├── layout.css
│   │   ├── reset.css
│   │   ├── responsive.css
│   │   └── variables.css
│   ├── js/
│   │   ├── alerts.js
│   │   ├── app.js
│   │   ├── graphemes.js
│   │   ├── messages.js
│   │   ├── preferences.mjs
│   │   ├── socket.js
│   │   ├── sound.mjs
│   │   ├── time.mjs
│   │   ├── typing.mjs
│   │   ├── ui.js
│   │   └── users.js
│   └── index.html
├── src/
│   ├── server/
│   │   ├── clients.js
│   │   ├── index.js
│   │   ├── protocol.js
│   │   └── websocket.js
│   └── shared/
│       └── constants.js
├── test/
│   ├── alerts.test.js
│   ├── constants.test.js
│   ├── join-retry.test.js
│   ├── protocol.test.js
│   ├── server.test.js
│   ├── time.test.js
│   └── typing.test.js
│
├── .gitignore
├── LICENSE
├── README.md
├── package.json
└── package-lock.json
```

## Nearbit Protocol

Nearbit uses JSON messages over WebSocket.

Example client message (the server injects `sender` from the session; clients never send it):

```json
{ "type": "message", "content": "Hello!" }
```

Initial event types:

```text
join
message
user_list
typing
ping
welcome
system
pong
error
```

The protocol is documented in:

```text
docs/PROTOCOL.md
```

## Initial Features

The current alpha supports:

* Username selection
* Joining a Nearbit server
* Joining an open room by name (`geral` by default)
* Real-time messaging
* Replay of the latest 50 messages per room during the current server session; room history is cleared on restart
* Online user list
* Join and leave events
* Multi-user typing indicator
* Connection status
* Responsive mobile interface
* Responsive desktop interface
* Basic message validation
* Automatic scrolling
* Basic reconnection handling
* Optional incoming-message sounds
* Optional browser notifications

## Optional alerts

Incoming-message sounds and browser notifications can be enabled independently in the chat. Both start disabled; notification permission is requested only when you turn that option on, and notifications appear only while the chat tab is hidden. Preferences are saved in this browser. The sound is synthesized locally and adds no external media or package dependency.

## Security warning

Nearbit is an **open LAN room**: there is no authentication and no TLS.
Anyone on the same network can join with any free display name and read
the traffic. Never expose the port to the internet (port-forwarding,
tunnels, public hosting).

Named rooms are not private: anyone on the LAN who knows a room name can join it.

## Security Principles

Even though Nearbit initially operates only on a LAN, incoming data must never be trusted automatically.

The project should:

* Validate WebSocket messages
* Reject malformed JSON
* Limit username length
* Limit message length
* Never render incoming messages using unsafe HTML
* Prefer `textContent` over `innerHTML`
* Handle disconnected clients correctly
* Avoid exposing unnecessary server functionality

## Development

Install dependencies:

```bash
npm install
```

Start the server:

```bash
npm start
```

During development:

```bash
npm run dev
```

The default Nearbit port is `5050`. Override with `PORT` and `HOST`
environment variables, e.g. `PORT=8080 HOST=127.0.0.1 npm start`.
Requires Node.js 22 or newer. For production, use a currently supported LTS
release; see the [Node.js release schedule](https://nodejs.org/en/about/previous-releases).
Run the tests with `npm test`.

When a reverse proxy terminates TLS, set `TRUSTED_PROXY_IPS` to a comma-separated
list of the proxy's exact source IP addresses. The proxy must preserve `Host`
and overwrite `X-Forwarded-Proto` with one `http` or `https` value; forwarding
headers from other addresses are ignored. Restrict direct access to the backend
to the trusted proxy.

## Development Roadmap

### v0.1.0-alpha

* HTTP server
* WebSocket server
* Username selection
* Real-time messages
* Connected users
* Responsive interface
* Basic Nearbit protocol

### v0.2

* [x] Session-only message history (latest 50 messages)
* [x] Locale-aware timestamps
* [x] Optional notification sounds and browser notifications
* [x] Multi-user typing indicator
* [x] Improved reconnection handling
* [x] Join/leave system messages

### v0.3

* [x] Independent open rooms (`geral` by default)
* File transfer
* Images
* Device discovery

### v0.4

* PWA support
* Installable mobile interface

### Future

Possible future experiments include:

* End-to-end encryption
* QR pairing
* Peer-to-peer communication
* WebRTC
* Native clients
* Automatic LAN discovery

## Project Status

Nearbit is currently under active development, with the v0.1.0-alpha MVP available.

Current target:

```text
v0.1.0-alpha
```

## License

License to be defined.

---

## KORV Labs

This project is part of the **KORV Labs** ecosystem — an independent technology lab building software, developer tools, and digital products.
