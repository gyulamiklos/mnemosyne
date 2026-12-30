# A hub a saját gépeden

A hub az a családfa, amelyet a rokonok böngészőben néznek. Itt a te gépeden fut: nem kell hozzá szerver, sem domain. Minden parancsot a projekt mappájában adj ki, terminálban.

> **Csak kedvcsinálónak:** `scripts/hub-local.sh --demo` egy kitalált családdal indul, és a végén mindent töröl. Kiírja a neveket, a jelszót és a linkeket. A telefonhoz: `scripts/hub-local.sh --demo --wifi`.

## 1. Indítás és az első adminisztrátor

```bash
scripts/hub-local.sh
```

Első alkalommal három dolgot kérdez (angolul):

- **Name of the family tree**: a családfa neve, ezt látják a rokonok.
- **Your name**: ezzel a névvel fogsz belépni.
- **Password**, majd **Once more**: legalább 8 karakter. Gépelés közben nem látszik.

Ezután kiírja a hub címét (**Open**) és a **Publisher key** nevű kulcsot. A kulcs csak ritkán kell, egy külön közzétett ág linkjeihez, de többé nem látható: tedd el a jelszókezelődbe. Az ablakot hagyd nyitva, amíg a hub kell.

## 2. A családfa feltöltése

1. Nyisd meg a kiírt címet a böngészőben, és lépj be. A kezdőlap három lépést mutat: **Kódot kérek** → **Másolom a kódot**.
2. A Mnemosyne-ben: **Családi hub**. Illeszd be a kódot, majd **Kapcsolódom**.
3. **A családfám küldése** → **Mindenkit**, vagy **Csak egy részt**, ha csak egy ág menjen.
4. Nézd át: **pontosan ez kerül fel**. Ami privát, itthon marad, de egy szövegben még szerepelhet a neve; erre figyelmeztet. Az a kép és dokumentum is itthon marad, amelyhez senki sincs hozzárendelve. Végül **Küldés**.

A kód olyan, mint egy jelszó: a hub címe és a te kulcsod van benne. Csak egyszer látható. Ha elvész, kérj újat; a régi akkor megszűnik.

Az első feltöltés azonnal a hub családfája lesz. **Egy későbbi már nem változtat rajta**, és nem is töröl róla: ami egyszer felkerült, a hubon marad. Ha valami tévedésből ment fel, állítsd le a hubot, nevezd át a `~/.local/share/mnemosyne-hub` mappát, és kezdd újra az 1. ponttól.

## 3. Telefon a saját Wi-Fi-den

Állítsd le a hubot (Ctrl+C), és indítsd így:

```bash
scripts/hub-local.sh --wifi
```

> **Itt nincs titkosítás (HTTPS).** Aki ugyanazon a hálózaton van, elolvashatja, ami átmegy rajta, a jelszót és a linkeket is. Csak olyan otthoni hálózaton használd, amelyben megbízol, vendég-, kávézói vagy munkahelyi Wi-Fi-n soha. Olyan jelszót válassz, amelyet máshol nem használsz.

A kiírt címet (például `http://192.168.1.20:8100`) a QR-kóddal nyithatod meg a telefonon.

Az app is használhatja ezt a címet. Ha olyan kódot kap, amelyben ez van, megkérdezi, megbízol-e a hálózatban; címenként egyszer. Ami már kapcsolódik a `127.0.0.1`-es címmel, úgy is marad.

**Meghívás:** a gépeden nyisd meg a kiírt címet, lépj be, majd **Tagok** → **Meghívok valakit**. A *néző* a linkjével lép be, a *szerkesztő* jelszót választ magának. A link jelszó: csak annak add, akié. Próbáld ki előbb a saját telefonodon.

**Egy kód az egész családnak:** **Tagok** → **Új kód**. Elküldheted a családi csoportba, vagy kinyomtathatod. Aki megnyitja, beírja a nevét, és nézheti a fát; küldeni akkor tud, ha a **Tagok** oldalon jóváhagyod. *Azonnal* módban az is látja az élő rokonokat, akinek csak továbbküldték a kódot; a *Jóváhagyás után* módban senki sem lát semmit, amíg be nem engeded.

**Ha a telefon nem éri el:**
- Ugyanazon a Wi-Fi-n van? Vendéghálózatról nem megy.
- Fut VPN a gépen? Kapcsold be benne a helyi hálózat elérését (Mullvadban: *Local network sharing*).
- Van tűzfal? `sudo ufw allow from 192.168.0.0/16 to any port 8100 proto tcp`
- Rossz címet írt ki? `scripts/hub-local.sh --wifi=192.168.1.20`

Ha a router új címet ad a gépnek, a régi linkek nem nyílnak meg. Állíts be a routerben állandó címet ennek a gépnek.

## 4. Saját családfa feltöltése

Akinek saját Mnemosyne-je van, abból is küldhet a közös fába. Szerkesztőnek vagy adminisztrátornak kell lennie a hubon.

1. A hub oldalán: **Beállítások** → **Asztali app összekötése** → **Kódot kérek**. A kód csak egyszer látható, és csak az övé.
2. A saját alkalmazásában a **Családi hub** lapon beilleszti a kódot, kiválasztja, mit küld, átnézi, és elküldi.
3. A hubon, **A feltöltés rendezése** oldalon eldönti a kérdéses dolgokat: ugyanaz az ember-e két hasonló nevű, melyik dátum a jó, kihez tartozik, akinek nincs kapcsolata.
4. **Beküldi**, és az adminisztrátor átnézi. Az adminisztrátor saját feltöltése azonnal bekerül.

A feltöltés semmit sem töröl a hubról. Ha később újra küld, csak az új dolgok jönnek.

Másik gépről is megy, ha ugyanazon az otthoni hálózaton van, és a hub `--wifi`-vel fut. Az alkalmazás ilyenkor szól, hogy nincs titkosítás. Az interneten át csak `https://` címre küld.

**Hazahozás:** ugyanitt, a **Hazahozás** gombbal nézi meg, mit módosítottak mások a hubon, és kiválasztja, mit vesz át.

## 5. Leállítás és újraindítás

**Ctrl+C** a hub ablakában. Újra ugyanazzal a paranccsal indul, és már nem kérdez semmit: a családfa, a tagok és a belépések megmaradnak.

## 6. Másolat és visszaállítás

```bash
scripts/hub-local.sh copy /media/<lemez neve>     # közben a hub futhat
scripts/hub-local.sh restore <a másolat mappája>  # előbb állítsd le a hubot
```

Mappa nélkül a `copy` ugyanarra a lemezre másol; az tévedés ellen jó, elromlott lemez ellen nem. A másolat **nincs titkosítva**. Visszaállításkor a mostani adatok megmaradnak a hub mappájában `data.before-…` néven. A másolat óta eltávolított tagok és linkek **újra élnek**: nézd át a tagokat.

Elfelejtett jelszó: `scripts/hub-local.sh admin password "A neved"`.

## Amit ez nem tud

- **Kívülről senki sem éri el**, csak aki a Wi-Fi-den van. A távoli rokonokhoz szerver kell: [hub-server.md](hub-server.md).
- **Ha a gép ki van kapcsolva vagy alszik, a hub sem megy.**
- A lemezen az adatok nincsenek titkosítva: `~/.local/share/mnemosyne-hub`.
- **Telefonon** a dokumentumok és a kapcsolatok oldala még nem látható; számítógépen működnek.
