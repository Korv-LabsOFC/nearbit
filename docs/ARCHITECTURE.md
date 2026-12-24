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

## Backpressure e quadros de controle

Cada conexão tem um orçamento de 1 MiB para quadros de dados, pings de heartbeat e pongs de protocolo que ainda estão pendentes de saída. Com `perMessageDeflate` desligado, o `bufferedAmount` de `ws` 8.23.4 representa bytes já enfileirados no socket mais bytes ainda pendentes no Sender; antes de adicionar um quadro, o servidor soma também o payload e o cabeçalho desse próximo quadro. Quadros de dados server-side usam cabeçalho de 2, 4 ou 10 bytes conforme o tamanho do payload.

O `autoPong` interno do `ws` fica desativado para que cada ping recebido seja respondido com o mesmo payload por um pong que passa pelo mesmo orçamento. Heartbeats continuam ativos. Quadros de controle aceitam até 125 bytes de payload e usam cabeçalho server-side de 2 bytes, totalizando no máximo 127 bytes; a conexão é encerrada antes de enfileirar um ping ou pong que excederia o teto. O excesso encerra somente o socket afetado.

Exceção: o quadro `close` do handshake é emitido pelo próprio `ws` fora desse orçamento. Há no máximo um quadro de fechamento server-side por conexão; seu payload é limitado a 125 bytes (código de 2 bytes e razão de até 123 bytes), mais cabeçalho de 2 bytes. Portanto, durante o fechamento, o `bufferedAmount` pode ultrapassar 1 MiB em até 127 bytes.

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
