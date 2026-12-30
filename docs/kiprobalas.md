# Kipróbálás: a közös családfa (hub) és az új kinézet

Minden itt leírt próba kitalált családdal megy, a saját adataidhoz nem nyúl. A parancsokat terminálban, a projekt mappájában add ki.

## Amit december 25-én kértél, és hol találod

| Amit kértél | Hol van |
|---|---|
| Telefonról is menjen el a fotó | A hubon: *Fotót küldök*. A kép másolata már a kiválasztáskor elkészül. **Igazi telefon még nem igazolta: ez az első próba.** |
| Semmi ne lógjon ki a telefon képernyőjéről | A hub minden oldala, magyarul és angolul |
| A kezdőlapról látszódjon, kié ez a családfa | A hub kezdőlapja: a jel, a családfa neve, egy gomb a fához |
| Egyszerűbb kapcsolódás az alkalmazásból | A hubon *Beállítások → Asztali app összekötése → Kódot kérek*, az alkalmazásban *Családi hub*. Utána két gomb van: *Küldés a hubra* és *Hazahozás* |
| Egy kód az egész családnak | *Tagok → Új kód*. Itt hagyod jóvá és itt küldöd el, aki ezzel jött |
| Meghívás valakinek az adatlapjáról | Egy élő rokon adatlapján: *Meghívom* |
| A felhasználónevem módosítása | *Továbbiak → A felhasználóneved*, számítógépen *Beállítások → A felhasználóneved* |
| Több hub | Csak terv: [a leírás](specs/2026-12-25-several-hubs.md) végén négy kérdés vár rád. Addig egy projektet egy hubhoz kapcsolj |

## Indítás

```bash
scripts/hub-local.sh --demo --wifi   # a hub; kiírja a címet, a neveket, a jelszót, a linkeket és egy QR-kódot
scripts/try-looks.sh                 # külön ablakban: az asztali alkalmazás
```

Mindkettőt `Ctrl+C` állítja le. A telefon ugyanazon a Wi-Fi-n legyen; ha nem éri el a hubot, a [hub-local.md](hub-local.md) 3. pontja segít. Ott van az is, hogyan indul a saját családoddal.

## Tizenöt perc, sorban

1. **Egy kód a családnak (4 perc).** A gépen nyisd meg az **Open** címet, és lépj be Példaházy Eszterként. *Tagok → Új kód → Elkészítem a kódot*. Olvasd be a telefonnal, válassz egy nevet és egy jelszót (legalább 8 karakter), *Belépek*, aztán *Majd később*. Nézni már tudsz, küldeni még nem. A gépen *Kész*, majd a *Tagok* oldal tetején *Jóváhagyom*. Egy percen belül a telefonon is lehet küldeni.
2. **Fotó a telefonról (3 perc). Ez a legfontosabb próba.** A telefonon *Továbbiak → Fotót küldök → Fényképek kiválasztása*. Válassz egy nagy képet, várj tíz másodpercet, *Kép küldése*. Ha a képen az áll, hogy *válaszd ki újra*, próbáld *A fájlok közül* gombbal is, és jegyezd fel, melyik működött.
3. **A kezdőlap és a fa (2 perc).** Még a telefonon: *Kezdőlap*, majd *Megnyitom a családfát*, és koppints valakire. Jól olvasható? Eltalálod a gombokat?
4. **Az alkalmazás és a hub (4 perc).** A gépen, Eszterként: *Beállítások → Asztali app összekötése → Kódot kérek → Másolom a kódot*. Az alkalmazásban *Családi hub*, illeszd be, *Kapcsolódom*. A hálózatra vonatkozó kérdésnél: *Megbízom ebben a hálózatban*. Aztán *Küldés a hubra* (üres hubon *A családfám küldése*) *→ Mindenkit*, és nézd át, mi menne el.
5. **Átnézés és búcsú (2 perc).** A hubon *Átnézés*: ott vár a telefonról küldött fotó. Nyisd meg, a pipával fogadd el, majd *Beviszem a fába*. Az *Átnézés* oldal alján, az *Előzmények* alatt ott a bejegyzése. Végül *Tagok*, nyisd meg a kódot, *Visszavonom a kódot*, jelöld be, hogy az is menjen, aki ezzel jött, és erősítsd meg. A telefon egy percen belül kikerül.

## Mi nincs kész

- **Igazi telefonon, igazi szerveren, Windowson és Macen** ez a változat még nem futott. Minden próba ezen a gépen, Chrome-ban ment.
- **Telefonon** a hub *Dokumentumok* és *Kapcsolatok* oldala. Számítógépen működnek.
- **Az alkalmazás új stílusai** (Alap, Album, Ágak) csak a *Képek*, a *Genealógia* és az adatlap oldalán vannak kidolgozva.
- **Letöltés az alkalmazásból:** a képek egyszerű letöltése és a fa PNG-képe a privát dolgokat is tartalmazza. A megosztás és a hub nem.
- **Elfelejtett jelszó:** *Tagok*, nyisd meg az illetőt, *Új jelszó*. A kapott linkkel újat választ. Az elveszett személyes link nem kérhető vissza; akkor hívd meg újra.

## Amit csak te tudsz megtenni

1. **Kipróbálni valódi telefonon**, lehetőleg egy iPhone-on és egy androidoson, és egy idősebb rokonnal is.
2. **Dönteni** a [decisions.md](decisions.md) „awaiting the user's approval” pontjairól. A legfontosabbak: az új kód alapból *Azonnal* beenged, és így az élő rokonok is látszanak; a *Mindenkit* gomb itthon hagyja azokat a fotókat, amelyekhez senki sincs hozzárendelve; maradjon-e mindhárom stílus.
3. **Szervert, domaint és tárhelyet rendelni**, ha a távoli rokonoknak is kell: [hub-server.md](hub-server.md), az összejövetel előtt pedig a [hub-gathering-checklist.md](hub-gathering-checklist.md).
4. **Átnézni és beolvasztani az ágat.**
