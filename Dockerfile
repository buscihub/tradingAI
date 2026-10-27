# Trader per studente: Bun + Claude Code, fuso orario di Roma, comando `schedule`.
FROM node:22-slim
RUN npm install -g bun @anthropic-ai/claude-code && rm -rf /root/.npm
ENV TZ=Europe/Rome
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY test ./test
# Volumi persistenti: senza, a ogni riavvio perdi testimone e lucchetto.
VOLUME ["/app/state", "/app/logs"]
EXPOSE 8787
# Chiavi: variabili d'ambiente (-e) con gli stessi nomi di secrets.example.ts,
# più CLAUDE_CODE_OAUTH_TOKEN (da `claude setup-token`): nel container nessuno ha fatto il login.
CMD ["bun", "run", "schedule"]
