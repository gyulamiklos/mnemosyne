# Állapot

Frissítve: 2026-11-06. Egy oldal maradjon: a `/agentic-code:save-work` írja újra, a `/agentic-code:resume-work` olvassa elsőként.

## Mi ez
Helyben futó családi fotó- és családfa-alkalmazás (FastAPI + SQLite, React/TS), PyInstallerrel csomagolva, a `main`-ről kiadva.

## Most
- Fejlesztés átköltöztetése Windowsról Linuxra: a környezet áll (`.venv` Python 3.11 `uv`-val, `npm ci`), `scripts/check.sh` zöld, a backend `scripts/dev.sh backend`-del fut egy üres scratch projekten.
- Valós projektadat még nincs ezen a gépen: amíg nincs, minden ellenőrzés üres scratch projekten fut, a migrációk és exportok valós adaton nem próbálhatók ki.

- Linux-build: `build_linux.sh`, CI mátrix `ubuntu-22.04` ág, `Mnemosyne-linux.tar.gz`, Linux updater-szkript. Helyben megépítve és kipróbálva (indulás, frissítés siker- és hibaága). A CI-ág még nem futott, az első push-nál derül ki.

## Nyitott ágak és PR-ek
- (nincs)

## Blokkolva / várakozik
- Valós projekt átmásolása Windowsról (`scripts/dev.sh copy <mappa>` viszi mindhárom DB-fájlt).

## Következő lépés
1. Egy valós projekt átmásolása, majd `scripts/dev.sh copy` és egy migráció-futtatás kétszer (idempotencia) Linuxon.
2. Első push után: a Linux CI-ág lefutott-e, és a kiadásban ott van-e a `Mnemosyne-linux.tar.gz`. Ha a Linux-ág elbukik, a `release` job a Windows- és Mac-kiadást is visszatartja (`needs: build`).
## Súrlódás
- (még nincs; soronként: mi volt lassú vagy hibázott többször, milyen gyakran)
