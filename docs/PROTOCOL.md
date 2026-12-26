# Protocolo Nearbit

Todos os eventos são objetos JSON enviados pelo WebSocket. O campo `type` identifica o evento.

## Cliente para servidor

Entrada:

```json
{ "type": "join", "username": "Israel" }
```

O campo opcional `room` seleciona uma sala. Se omitido, o cliente entra em `geral`, preservando o comportamento dos clientes anteriores.

```json
{ "type": "join", "username": "Israel", "room": "projeto" }
```

Mensagem:

```json
{ "type": "message", "content": "Olá!" }
```

Digitação:

```json
{ "type": "typing", "active": true }
```

Ping:

```json
{ "type": "ping" }
```

O nome é obrigatório, recebe `trim`, tem limite de 24 caracteres percebidos (clusters de grafemas), não pode repetir outro nome ativo sem diferenciar maiúsculas de minúsculas e rejeita controles ASCII/C1 e controles invisíveis U+00AD, U+061C, U+200B–U+200F, U+202A–U+202E, U+2060, U+2066–U+2069 e U+FEFF. O conteúdo tem limite de 500 caracteres percebidos. JSON inválido, eventos desconhecidos e payloads inválidos dentro do limite de transporte geram `error`.

Cada payload JSON de entrada tem limite de 16 KiB UTF-8. A interface verifica o tamanho do JSON serializado das mensagens antes de enviá-las; se ultrapassar o limite, mantém o texto no campo e mostra um aviso, evitando que o WebSocket encerre a conexão.

O nome da sala é normalizado para NFC e recebe `trim`; aceita até 24 grafemas e letras, números, espaços, ponto, hífen e sublinhado. A comparação não diferencia maiúsculas de minúsculas. Salas são abertas, não privadas: qualquer pessoa na rede que conheça o nome pode entrar. Os usernames continuam únicos no servidor inteiro.

Por conexão, o servidor limita a 60 mensagens válidas `message` e, separadamente, a 60 outros eventos de entrada por janela de 10 segundos. Eventos de digitação não consomem a cota de mensagens. Ao exceder uma cota, eventos adicionais são descartados e o servidor envia no máximo um aviso `error` por janela daquela cota.

Conexões WebSocket que não enviam o evento `join` em até 30 segundos são encerradas pelo servidor; o prazo é cancelado quando a entrada é aceita.

## Servidor para cliente

Boas-vindas:

```json
{ "type": "welcome", "username": "Israel", "room": "projeto" }
```

Mensagem distribuída:

```json
{
	"type": "message",
	"sender": "Israel",
	"content": "Olá!",
	"timestamp": "2026-08-07T12:00:00.000Z"
}
```

Lista de usuários:

```json
{ "type": "user_list", "users": ["Israel", "Ana"] }
```

Os demais eventos são `system` (`content`), `typing` (`sender` e `active`), `pong` e `error` (`message`).

## Histórico da sessão

Depois de `welcome`, quem entra recebe até as 50 mensagens mais recentes da sala como eventos `message` comuns, em ordem cronológica. O servidor mantém até 32 salas em memória; ao criar outra sala, remove a sala inativa menos recentemente usada (exceto `geral`). Se todas as salas estiverem ativas, uma nova entrada recebe `error`. O histórico existe somente na memória do servidor e é apagado quando o processo reinicia; eventos de sistema não são armazenados.
