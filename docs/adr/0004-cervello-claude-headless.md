# ADR-0004: Il cervello è `claude -p` senza strumenti, con schema JSON

- **Data:** 2026-10-27
- **Stato:** Accettata
- **Task collegato:** §5.1 · 0.5

## Contesto

Serve una decisione in linguaggio naturale (cosa comprare e perché), ma il programma ha bisogno di dati strutturati e di
un comportamento prevedibile, sull'abbonamento esistente.

## Decisione

Claude Code headless: `claude -p --tools "" --json-schema … --no-session-persistence`, prompt via stdin. La risposta passa
da `parseDecision`, che rifiuta JSON troncato, campi mancanti e quantità non valide. Per cambiare cervello si cambia solo `src/llm.ts`.

## Alternative considerate

- **Agente con strumenti che legge il conto e invia ordini da solo** — scartata: agirebbe fuori dal controllo della gabbia.

## Conseguenze

Il modello non può agire, solo proporre. Se il cervello cade o risponde male, nessun ordine nuovo e lo stop loss gira
comunque. Dipende da rete e login di Claude Code; su un server serve `CLAUDE_CODE_OAUTH_TOKEN`.
