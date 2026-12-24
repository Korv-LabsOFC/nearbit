# Arquitetura

Nearbit é uma aplicação web servida por um único processo Node.js na rede local.

```text
Navegador
	| HTTP: arquivos estáticos
	v
Express + HTTP Server
	| WebSocket
	v
Gerenciador de clientes em memória
```

## Servidor

`src/server/index.js` cria o servidor HTTP, serve `public/` e expõe `/health`. O módulo `websocket.js` anexa um `WebSocketServer` ao mesmo servidor, portanto HTTP e WebSocket usam a mesma porta (`5050` por padrão).

`clients.js` mantém conexões e membership de sala em memória. Cada socket começa sem nome e sem sala; só pode publicar depois de um `join` aceito. Usernames continuam únicos no servidor inteiro. Mensagens, digitação, avisos de entrada/saída e listas de usuários são enviados somente aos membros daquela sala.

## Cliente

O navegador é uma aplicação Vanilla JavaScript dividida por responsabilidade:

* `socket.js` controla conexão, eventos e reconexão.
* `messages.js` cria mensagens com `textContent`.
* `users.js` renderiza a lista de pessoas online.
* `ui.js` atualiza status, contadores e a lista de participantes que estão digitando.
* `app.js` coordena formulários e estado da tela.

Não há banco de dados: cada sala mantém até 50 mensagens recentes durante a execução. O servidor mantém até 32 salas; quando precisa abrir outra, remove a sala inativa menos recentemente usada, exceto a sala padrão `geral`. Se todas as salas estiverem ativas, novas entradas em uma sala ainda não existente são recusadas. O estado é apagado quando o processo reinicia; nenhuma mensagem é persistida em disco. Salas são abertas, não mecanismos de privacidade.

## Segurança básica

O servidor analisa JSON, aceita somente os tipos documentados e limita nomes a 24 caracteres e mensagens a 500. O navegador nunca interpreta texto recebido como HTML.
