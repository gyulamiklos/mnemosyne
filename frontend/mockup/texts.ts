/** Every text of the mock-up, in both languages. `en` must have the keys of `hu`, or it does not compile. */
import { useMemo } from 'react'
import { useSettings } from '../src/SettingsContext'

const hu = {
  'app.name': 'Mnemosyne Hub',
  // navigation
  'nav.home': 'Kezdőlap', 'nav.tree': 'Családfa', 'nav.people': 'Emberek', 'nav.photos': 'Fotók', 'nav.events': 'Események',
  'nav.review': 'Átnézés', 'nav.upload': 'Feltöltés', 'nav.send': 'Fotót küldök', 'nav.draft': 'Vázlat', 'nav.signout': 'Kilépés', 'nav.main': 'Fő menü', 'nav.more': 'Továbbiak', 'nav.family': 'Család', 'nav.pictures': 'Fényképek', 'nav.work': 'Közös munka',
  'mode': 'Megjelenés', 'mode.dark': 'Sötét', 'mode.light': 'Világos', 'mode.toDark': 'Sötétre váltok', 'mode.toLight': 'Világosra váltok',
  // general
  'close': 'Bezárás', 'back': 'Vissza', 'cancel': 'Mégse', 'save': 'Mentés', 'undo': 'Visszavonás', 'search': 'Keresés', 'edit': 'Szerkesztés', 'retry': 'Újra', 'all': 'Mind', 'empty': 'üres', 'unnamed': 'név nélkül', 'loading': 'Betöltés…',
  'loadFailed': 'A család adatait nem sikerült betölteni.', 'loadHint': 'Készítsd el őket: python3 scripts/sample_archive.py <mappa> --web frontend/mockup/data',
  'notFound': 'Ez az oldal nincs meg.', 'notFoundHint': 'Lehet, hogy közben törölték.', 'toHome': 'A kezdőlapra', 'photos.n': '{n} fotó', 'people.n': '{n} ember', 'events.n': '{n} esemény',
  'ago.hours': '{n} órája', 'ago.day': 'tegnap', 'ago.days': '{n} napja', 'ago.now': 'most',
  // sign in
  'signin.title': 'Belépés', 'signin.name': 'Név', 'signin.password': 'Jelszó', 'signin.show': 'Jelszó mutatása', 'signin.go': 'Belépek',
  'signin.wrong': 'A név vagy a jelszó nem jó. Nézd meg, nincs-e bekapcsolva a nagybetű.', 'signin.slow': 'Túl sok próbálkozás. Várj egy percet, aztán próbáld újra.', 'signin.missing': 'Írd be a neved és a jelszavad.',
  'signin.forgot': 'Elfelejtett jelszó? Az adminisztrátor tud újat adni.', 'signin.invited': 'Meghívót kaptam',
  'invite.title': 'Szia, {name}!', 'invite.text': '{by} meghívott a család közös fájába. Válassz egy jelszót, és máris szerkesztheted.', 'invite.password': 'Új jelszó', 'invite.again': 'Még egyszer', 'invite.hint': 'Legalább 12 karakter. Három-négy szó egymás után jól megjegyezhető.', 'invite.go': 'Elfogadom a meghívót',
  'invite.short': 'Még {n} karakter kell.', 'invite.common': 'Ezt túl könnyű kitalálni. Válassz másikat.', 'invite.differs': 'A két jelszó nem egyezik.',
  // home
  'home.hello': 'Szia, {name}!', 'home.new': 'Újdonságok', 'home.days': 'Közelgő napok', 'home.draft': 'A vázlatodban {n} változás van', 'home.draftHint': 'Csak te látod, amíg be nem küldöd.', 'home.review': '{n} javaslat vár rád', 'home.reviewHint': 'Tőled függ, mi kerül be a fába.', 'home.upload': 'Egy feltöltés válaszokra vár', 'home.uploadHint': '{n} kérdés maradt.',
  'home.returned': 'Visszakaptad a javaslatodat', 'home.noDays': 'A következő hetekben nincs évforduló.',
  'news.photos': '{by} {n} fotót tett fel', 'news.story': '{by} történetet írt', 'news.event': '{by} eseményt vett fel', 'news.person': '{by} kiegészített valakit',
  'day.birthday': '{n}. születésnap', 'day.anniversary': '{n} éve', 'day.today': 'ma', 'day.tomorrow': 'holnap', 'day.in': '{n} nap múlva',
  // search
  'search.placeholder': 'Név, esemény, évszám, történet', 'search.none': 'Nincs találat erre: „{q}”', 'search.noneHint': 'Próbáld kevesebb betűvel, vagy csak a vezetéknévvel.', 'search.people': 'Emberek', 'search.events': 'Események', 'search.stories': 'Történetek', 'search.photos': 'Fotók', 'search.start': 'Kit vagy mit keresel?',
  // the four lines (look `branches`)
  'lines.title': 'A négy ág', 'lines.some': 'Az ágak', 'lines.filter': 'Szűrés ágra', 'lines.none': 'Ezen az ágon még nincs itt semmi.', 'lines.showAll': 'Mind a négy ág', 'lines.from': 'A színek {name} nagyszüleit követik.', 'lines.outside': 'A négy ágon kívül', 'lines.whose': 'Ágak: {name}', 'lines.noParents': 'Itt nem ismert szülő, ezért nincs megmutatható ág.',
  // tree
  'tree.of': '{name} családfája', 'tree.whole': 'Az egész fa', 'tree.near': 'Csak a közeliek', 'tree.fit': 'Egészben', 'tree.in': 'Nagyítás', 'tree.out': 'Kicsinyítés', 'tree.center': 'Középre', 'tree.me': 'Vissza hozzám', 'tree.root': 'Innen nézem a fát',
  'tree.up.open': '{name} szüleinek megnyitása', 'tree.up.close': '{name} szüleinek becsukása', 'tree.side.open': '{name} testvéreinek megnyitása ({n})', 'tree.side.close': '{name} testvéreinek becsukása', 'tree.down.open': '{name} utódainak megnyitása ({n})', 'tree.down.close': '{name} utódainak becsukása', 'tree.help': 'Nyilakkal lépkedhetsz, az Enter megnyit valakit, a + és a − nagyít.',
  // person
  'person.open': 'Teljes oldal', 'person.life': 'Élete', 'person.family': 'Család', 'person.photos': 'Fotók', 'person.stories': 'Történetek', 'person.documents': 'Iratok', 'person.events': 'Események', 'person.inTree': 'Megnézem a fában', 'person.none': 'Erről még nem tudunk semmit.',
  'person.parents': 'Szülők', 'person.spouses': 'Házastárs', 'person.children': 'Gyerekek', 'person.siblings': 'Testvérek', 'person.noPhotos': 'Még nincs róla fotó.', 'person.noStories': 'Még nincs róla történet.', 'person.addStory': 'Történetet írok', 'person.correct': 'Javítást javaslok', 'person.changed': 'a vázlatodban',
  'person.storyTitle': 'Cím', 'person.storyText': 'A történet', 'person.filter': 'Szűrés név szerint', 'person.noMatch': 'Nincs ilyen nevű ember.', 'person.expand': 'A lap felhúzása', 'person.shrink': 'A lap lehúzása',
  'field.last_name': 'Vezetéknév', 'field.first_name': 'Keresztnév', 'field.nickname': 'Becenév', 'field.birth_date': 'Született', 'field.birth_place': 'Születési hely', 'field.death_date': 'Meghalt', 'field.death_place': 'Halál helye', 'field.occupation': 'Foglalkozás', 'field.religion': 'Vallás', 'field.education': 'Iskola', 'field.title': 'Cím', 'field.date': 'Dátum', 'field.place': 'Helyszín', 'field.description': 'Leírás', 'field.exif_date': 'Mikor készült', 'field.person_id': 'Név a képen',
  'date.hint': 'Év, vagy év-hónap-nap: 1911 vagy 1911-07-26', 'date.wrong': 'Így írd: 1911 vagy 1911-07-26', 'date.order': 'A halála nem lehet korábban, mint a születése.',
  'edit.live': 'Azonnal bekerül a fába.', 'edit.draft': 'A vázlatodba kerül. Akkor látják mások, ha beküldted és elfogadták.', 'edit.proposal': 'Javaslatként küldöd el, az adminisztrátor nézi át.', 'edit.send': 'Elküldöm', 'edit.toDraft': 'A vázlatba',
  'saved.live': 'Bekerült a fába.', 'saved.draft': 'A vázlatodba került.', 'saved.proposal': 'Elküldve. Szólunk, ha átnézték.', 'saved.nothing': 'Nem változott semmi.',
  // photos
  'photos.unknown': 'Dátum nélkül', 'photos.years': 'Ugrás évre', 'photos.none': 'Még nincs itt fotó.', 'photo.of': 'Fotó: {names}', 'photo.plain': 'Fotó', 'photo.names': 'Nevek a képen', 'photo.next': 'Következő', 'photo.prev': 'Előző', 'photo.at': '{i} / {n}', 'photo.who': 'Ki ő?', 'photo.failed': 'Ezt a képet nem sikerült betölteni.',
  // events
  'events.decade': '{n}-es évek', 'events.none': 'Még nincs esemény.', 'events.people': 'Akik ott voltak', 'events.photos': 'Fotók', 'events.jump': 'Ugrás évtizedre',
  // draft
  'draft.title': 'A vázlatod', 'draft.none': 'A vázlatod üres.', 'draft.noneHint': 'Amit szerkesztesz, ide kerül, amíg be nem küldöd.', 'draft.submit': 'Beküldöm átnézésre', 'draft.message': 'Üzenet az adminisztrátornak', 'draft.sent': 'Beküldve. Az adminisztrátor átnézi.', 'draft.drop': 'Mégse kell', 'draft.waitingHint': '{n} változás, beküldve {ago}.',
  'optional': 'nem kötelező',
  // changes
  'op.new': 'Új', 'op.change': 'Módosul', 'op.delete': 'Törlés',
  'change.person': 'Új ember', 'change.story': 'Új történet', 'change.event': 'Új esemény', 'change.photo': 'Új fotó', 'change.relation': 'Szülei: {names}', 'change.deleteEvent': 'Esemény törlése', 'change.deletePhoto': 'Fotó törlése', 'change.deleteStory': 'Történet törlése', 'change.deletePerson': 'Ember törlése', 'change.deleteRelation': 'Kapcsolat törlése',
  // review
  'review.title': 'Átnézés', 'review.none': 'Minden javaslatot átnéztél.', 'review.noneHint': 'Ha valaki újat küld, itt jelenik meg.', 'review.waiting': 'Átnézésre vár', 'review.done': 'Lezárva', 'review.n': '{n} változás', 'review.left': 'Még {n} döntés van hátra', 'review.ready': 'Minden eldőlt',
  'review.accept': 'Elfogadom', 'review.refuse': 'Elutasítom', 'review.acceptRest': 'A többit elfogadom', 'review.before': 'Most', 'review.after': 'Javasolt', 'review.finish': 'Lezárom', 'review.sendBack': 'Visszaküldöm', 'review.sendBackText': 'Mit nézzen át {name}?', 'review.sendBackGo': 'Visszaküldés',
  'review.conflict': 'Közben más is módosította', 'review.wasThen': 'Eredetileg', 'review.isLive': 'Most a fában', 'review.keepLive': 'A fában lévő marad', 'review.takeTheirs': 'A javasolt kerül be', 'review.blocked': 'Ehhez el kell fogadnod: {name}', 'review.accepted': 'Elfogadva', 'review.refused': 'Elutasítva',
  'review.applied': '{n} változás bekerült a fába.', 'review.appliedNone': 'A javaslat lezárva, semmi nem került be.', 'review.returned': 'Visszaküldve.', 'review.noChoice': 'Ezt neked kell eldöntened.',
  'status.submitted': 'Átnézésre vár', 'status.accepted': 'Elfogadva', 'status.partly': 'Részben elfogadva', 'status.returned': 'Visszaküldve', 'status.rejected': 'Elutasítva',
  'kind.edit': 'szerkesztés', 'kind.correction': 'javítás', 'kind.upload': 'feltöltés', 'kind.photos': 'fotók',
  // settle
  'settle.title': 'A feltöltés rendezése', 'settle.about': '„{file}”: {people} ember és {photos} fotó. {certain} embert biztosan felismertünk, a többit neked kell eldöntened.', 'settle.left': 'Még {n} kérdés', 'settle.allDone': 'Minden kérdésre válaszoltál.', 'settle.submit': 'Beküldöm átnézésre', 'settle.sent': 'A feltöltés beküldve. Az adminisztrátor átnézi.', 'settle.none': 'Nincs rendezésre váró feltöltés.', 'settle.noneHint': 'Az asztali alkalmazásból tudsz feltölteni.', 'settle.change': 'Mégis módosítom',
  'settle.hub': 'A közös fában', 'settle.yours': 'A feltöltésedben',
  'q.same': 'Ugyanaz az ember?', 'q.same.yes': 'Ugyanaz az ember', 'q.same.no': 'Két külön ember', 'q.same.yes.done': 'Ugyanaz az ember', 'q.same.no.done': 'Két külön ember',
  'q.date': 'Melyik dátum a helyes?', 'q.alone': 'Kihez tartozik?', 'q.alone.text': '{name} a feltöltésben senkivel nincs összekötve.', 'q.alone.child': '{name} gyermeke', 'q.alone.pick': 'Válassz szülőt', 'q.alone.skip': 'Kihagyom a feltöltésből', 'q.alone.keep': 'Kapcsolat nélkül viszem fel',
  'q.impossible': 'Ez a dátum nem lehet jó', 'q.impossible.text': '{name} a megadott adatok szerint a születése előtt halt meg.', 'q.impossible.fix': 'Kijavítom', 'q.impossible.drop': 'A halál dátuma maradjon üres',
  'q.loop': 'Ki kinek a szülője?', 'q.loop.text': 'A feltöltésben {a} és {b} egymás szülei.', 'q.loop.parent': '{a} a szülő', 'q.answered': 'Eldöntve',
  // send photos
  'send.title': 'Fotót küldök', 'send.text': 'Válassz képeket a telefonodról. Mielőtt bekerülnek, átnézi őket az adminisztrátor.', 'send.choose': 'Képeket választok', 'send.more': 'Még képet választok', 'send.sample': 'Kipróbálom mintaképekkel', 'send.note': 'Mit látunk rajtuk?', 'send.noteHint': 'Hol és mikor készültek, kik vannak rajtuk?', 'send.go': '{n} kép küldése', 'send.sending': '{done} / {n} elküldve', 'send.failed': '{n} kép nem ment át', 'send.failedOne': 'nem ment át', 'send.retry': 'Újra küldöm', 'send.done': 'Köszönjük!', 'send.doneText': '{n} kép megérkezett. Ha az adminisztrátor átnézte, a család is látja.', 'send.again': 'Küldök még', 'send.remove': 'Kiveszem', 'send.toPhotos': 'Megnézem a fotókat', 'send.dontClose': 'Ne zárd be az oldalt, amíg tart.',
  // the bar of the mock-up
  'bar.title': 'Makett', 'bar.look': 'Stílus', 'bar.role': 'Szerep', 'bar.size': 'Méret', 'bar.lang': 'Nyelv', 'bar.screens': 'Képernyők', 'bar.fill': 'Ablak', 'bar.phone': 'Telefon', 'bar.password': 'Belépés: {login} / {password}', 'bar.reset': 'Kezdés elölről', 'bar.open': 'A makett beállításai', 'bar.invite': 'Meghívó', 'bar.signin': 'Belépés', 'bar.reviewOne': 'Egy javaslat', 'bar.settle': 'Rendezés', 'bar.person': 'Egy ember',
  'role.admin': 'Adminisztrátor', 'role.editor': 'Szerkesztő', 'role.viewer': 'Néző',
  'look.base': 'Alap', 'look.album': 'Album', 'look.branches': 'Ágak',
}
export type TextKey = keyof typeof hu

const en: Record<TextKey, string> = {
  'app.name': 'Mnemosyne Hub',
  'nav.home': 'Home', 'nav.tree': 'Tree', 'nav.people': 'People', 'nav.photos': 'Photos', 'nav.events': 'Events',
  'nav.review': 'Review', 'nav.upload': 'Upload', 'nav.send': 'Send photos', 'nav.draft': 'Draft', 'nav.signout': 'Sign out', 'nav.main': 'Main menu', 'nav.more': 'More', 'nav.family': 'Family', 'nav.pictures': 'Pictures', 'nav.work': 'Working together',
  'mode': 'Appearance', 'mode.dark': 'Dark', 'mode.light': 'Light', 'mode.toDark': 'Switch to dark', 'mode.toLight': 'Switch to light',
  'close': 'Close', 'back': 'Back', 'cancel': 'Cancel', 'save': 'Save', 'undo': 'Undo', 'search': 'Search', 'edit': 'Edit', 'retry': 'Try again', 'all': 'All', 'empty': 'empty', 'unnamed': 'unnamed', 'loading': 'Loading…',
  'loadFailed': 'The family could not be loaded.', 'loadHint': 'Make it with: python3 scripts/sample_archive.py <folder> --web frontend/mockup/data',
  'notFound': 'This page is not here.', 'notFoundHint': 'It may have been deleted.', 'toHome': 'Go to the home page', 'photos.n': '{n} photos', 'people.n': '{n} people', 'events.n': '{n} events',
  'ago.hours': '{n} hours ago', 'ago.day': 'yesterday', 'ago.days': '{n} days ago', 'ago.now': 'now',
  'signin.title': 'Sign in', 'signin.name': 'Name', 'signin.password': 'Password', 'signin.show': 'Show password', 'signin.go': 'Sign in',
  'signin.wrong': 'The name or the password is wrong. Check that Caps Lock is off.', 'signin.slow': 'Too many attempts. Wait a minute and try again.', 'signin.missing': 'Enter your name and your password.',
  'signin.forgot': 'Forgot your password? The administrator can give you a new one.', 'signin.invited': 'I have an invitation',
  'invite.title': 'Hello {name}!', 'invite.text': '{by} has invited you to the family’s shared tree. Choose a password and you can start editing.', 'invite.password': 'New password', 'invite.again': 'Once more', 'invite.hint': 'At least 12 characters. Three or four words in a row are easy to remember.', 'invite.go': 'Accept the invitation',
  'invite.short': '{n} more characters needed.', 'invite.common': 'This is too easy to guess. Choose another one.', 'invite.differs': 'The two passwords are not the same.',
  'home.hello': 'Hello {name}!', 'home.new': 'What is new', 'home.days': 'Coming up', 'home.draft': 'Your draft has {n} changes', 'home.draftHint': 'Only you see it until you submit it.', 'home.review': '{n} proposals are waiting for you', 'home.reviewHint': 'You decide what goes into the tree.', 'home.upload': 'An upload needs answers', 'home.uploadHint': '{n} questions left.',
  'home.returned': 'Your proposal came back', 'home.noDays': 'No anniversaries in the coming weeks.',
  'news.photos': '{by} added {n} photos', 'news.story': '{by} wrote a story', 'news.event': '{by} added an event', 'news.person': '{by} added details about somebody',
  'day.birthday': 'turns {n}', 'day.anniversary': '{n} years ago', 'day.today': 'today', 'day.tomorrow': 'tomorrow', 'day.in': 'in {n} days',
  'search.placeholder': 'Name, event, year, story', 'search.none': 'Nothing found for “{q}”', 'search.noneHint': 'Try fewer letters, or only the family name.', 'search.people': 'People', 'search.events': 'Events', 'search.stories': 'Stories', 'search.photos': 'Photos', 'search.start': 'Who or what are you looking for?',
  'lines.title': 'The four lines', 'lines.some': 'The lines', 'lines.filter': 'Filter by line', 'lines.none': 'Nothing here on this line yet.', 'lines.showAll': 'All lines', 'lines.from': 'The colours follow the grandparents of {name}.', 'lines.outside': 'Outside the four lines', 'lines.whose': 'Lines: {name}', 'lines.noParents': 'No parents are known here, so there are no lines to show.',
  'tree.of': 'The tree of {name}', 'tree.whole': 'Whole tree', 'tree.near': 'Close family only', 'tree.fit': 'Fit', 'tree.in': 'Zoom in', 'tree.out': 'Zoom out', 'tree.center': 'Centre', 'tree.me': 'Back to me', 'tree.root': 'See the tree from here',
  'tree.up.open': 'Open the parents of {name}', 'tree.up.close': 'Close the parents of {name}', 'tree.side.open': 'Open the brothers and sisters of {name} ({n})', 'tree.side.close': 'Close the brothers and sisters of {name}', 'tree.down.open': 'Open the descendants of {name} ({n})', 'tree.down.close': 'Close the descendants of {name}', 'tree.help': 'The arrows move from person to person, Enter opens one, + and − zoom.',
  'person.open': 'Full page', 'person.life': 'Life', 'person.family': 'Family', 'person.photos': 'Photos', 'person.stories': 'Stories', 'person.documents': 'Documents', 'person.events': 'Events', 'person.inTree': 'Show in the tree', 'person.none': 'We know nothing about this yet.',
  'person.parents': 'Parents', 'person.spouses': 'Married to', 'person.children': 'Children', 'person.siblings': 'Brothers and sisters', 'person.noPhotos': 'No photos yet.', 'person.noStories': 'No stories yet.', 'person.addStory': 'Write a story', 'person.correct': 'Suggest a correction', 'person.changed': 'in your draft',
  'person.storyTitle': 'Title', 'person.storyText': 'The story', 'person.filter': 'Filter by name', 'person.noMatch': 'Nobody has this name.', 'person.expand': 'Pull the sheet up', 'person.shrink': 'Pull the sheet down',
  'field.last_name': 'Family name', 'field.first_name': 'First name', 'field.nickname': 'Nickname', 'field.birth_date': 'Born', 'field.birth_place': 'Place of birth', 'field.death_date': 'Died', 'field.death_place': 'Place of death', 'field.occupation': 'Occupation', 'field.religion': 'Religion', 'field.education': 'Education', 'field.title': 'Title', 'field.date': 'Date', 'field.place': 'Place', 'field.description': 'Description', 'field.exif_date': 'Taken', 'field.person_id': 'Name on the photo',
  'date.hint': 'A year, or year-month-day: 1911 or 1911-07-26', 'date.wrong': 'Write it like this: 1911 or 1911-07-26', 'date.order': 'The death cannot be earlier than the birth.',
  'edit.live': 'It goes into the tree at once.', 'edit.draft': 'It goes into your draft. Others see it when you have submitted it and it is accepted.', 'edit.proposal': 'You send it as a proposal, and the administrator reviews it.', 'edit.send': 'Send', 'edit.toDraft': 'Add to draft',
  'saved.live': 'It is in the tree.', 'saved.draft': 'It is in your draft.', 'saved.proposal': 'Sent. We will tell you when it has been reviewed.', 'saved.nothing': 'Nothing has changed.',
  'photos.unknown': 'No date', 'photos.years': 'Go to a year', 'photos.none': 'No photos here yet.', 'photo.of': 'Photo: {names}', 'photo.plain': 'Photo', 'photo.names': 'Names on the photo', 'photo.next': 'Next', 'photo.prev': 'Previous', 'photo.at': '{i} of {n}', 'photo.who': 'Who is this?', 'photo.failed': 'This photo could not be loaded.',
  'events.decade': '{n}s', 'events.none': 'No events yet.', 'events.people': 'Who was there', 'events.photos': 'Photos', 'events.jump': 'Go to a decade',
  'draft.title': 'Your draft', 'draft.none': 'Your draft is empty.', 'draft.noneHint': 'What you edit comes here until you submit it.', 'draft.submit': 'Submit for review', 'draft.message': 'Message to the administrator', 'draft.sent': 'Submitted. The administrator will review it.', 'draft.drop': 'Remove', 'draft.waitingHint': '{n} changes, submitted {ago}.',
  'optional': 'optional',
  'op.new': 'New', 'op.change': 'Changed', 'op.delete': 'Deletion',
  'change.person': 'New person', 'change.story': 'New story', 'change.event': 'New event', 'change.photo': 'New photo', 'change.relation': 'Parents: {names}', 'change.deleteEvent': 'Delete the event', 'change.deletePhoto': 'Delete the photo', 'change.deleteStory': 'Delete the story', 'change.deletePerson': 'Delete the person', 'change.deleteRelation': 'Delete the relation',
  'review.title': 'Review', 'review.none': 'You have reviewed every proposal.', 'review.noneHint': 'A new one will appear here.', 'review.waiting': 'Waiting for review', 'review.done': 'Finished', 'review.n': '{n} changes', 'review.left': '{n} decisions left', 'review.ready': 'Everything is decided',
  'review.accept': 'Accept', 'review.refuse': 'Refuse', 'review.acceptRest': 'Accept the rest', 'review.before': 'Now', 'review.after': 'Proposed', 'review.finish': 'Finish', 'review.sendBack': 'Send back', 'review.sendBackText': 'What should {name} look at again?', 'review.sendBackGo': 'Send back',
  'review.conflict': 'Somebody else changed it meanwhile', 'review.wasThen': 'Originally', 'review.isLive': 'Now in the tree', 'review.keepLive': 'Keep what is in the tree', 'review.takeTheirs': 'Take the proposed one', 'review.blocked': 'First you would have to accept: {name}', 'review.accepted': 'Accepted', 'review.refused': 'Refused',
  'review.applied': '{n} changes are in the tree.', 'review.appliedNone': 'The proposal is closed, nothing was taken over.', 'review.returned': 'Sent back.', 'review.noChoice': 'This one is for you to decide.',
  'status.submitted': 'Waiting for review', 'status.accepted': 'Accepted', 'status.partly': 'Partly accepted', 'status.returned': 'Sent back', 'status.rejected': 'Refused',
  'kind.edit': 'edits', 'kind.correction': 'correction', 'kind.upload': 'upload', 'kind.photos': 'photos',
  'settle.title': 'Settle the upload', 'settle.about': '“{file}”: {people} people and {photos} photos. {certain} people were recognised for certain; the rest is for you to decide.', 'settle.left': '{n} questions left', 'settle.allDone': 'You have answered every question.', 'settle.submit': 'Submit for review', 'settle.sent': 'The upload is submitted. The administrator will review it.', 'settle.none': 'No upload to settle.', 'settle.noneHint': 'You can upload from the desktop app.', 'settle.change': 'Change the answer',
  'settle.hub': 'In the shared tree', 'settle.yours': 'In your upload',
  'q.same': 'Is it the same person?', 'q.same.yes': 'The same person', 'q.same.no': 'Two people', 'q.same.yes.done': 'The same person', 'q.same.no.done': 'Two people',
  'q.date': 'Which date is right?', 'q.alone': 'Who do they belong to?', 'q.alone.text': '{name} is not connected to anybody in the upload.', 'q.alone.child': 'Child of {name}', 'q.alone.pick': 'Choose a parent', 'q.alone.skip': 'Leave out of the upload', 'q.alone.keep': 'Add without a connection',
  'q.impossible': 'This date cannot be right', 'q.impossible.text': 'According to these dates {name} died before being born.', 'q.impossible.fix': 'Correct it', 'q.impossible.drop': 'Leave the date of death empty',
  'q.loop': 'Who is whose parent?', 'q.loop.text': 'In the upload {a} and {b} are each other’s parents.', 'q.loop.parent': '{a} is the parent', 'q.answered': 'Decided',
  'send.title': 'Send photos', 'send.text': 'Choose photos on your phone. The administrator looks at them before they go in.', 'send.choose': 'Choose photos', 'send.more': 'Choose more', 'send.sample': 'Try it with sample photos', 'send.note': 'What do they show?', 'send.noteHint': 'Where and when were they taken, and who is on them?', 'send.go': 'Send {n} photos', 'send.sending': '{done} of {n} sent', 'send.failed': '{n} photos did not get through', 'send.failedOne': 'did not get through', 'send.retry': 'Send again', 'send.done': 'Thank you!', 'send.doneText': '{n} photos have arrived. The family will see them when the administrator has looked at them.', 'send.again': 'Send more', 'send.remove': 'Remove', 'send.toPhotos': 'Look at the photos', 'send.dontClose': 'Keep the page open until it is finished.',
  'bar.title': 'Mock-up', 'bar.look': 'Style', 'bar.role': 'Role', 'bar.size': 'Size', 'bar.lang': 'Language', 'bar.screens': 'Screens', 'bar.fill': 'Window', 'bar.phone': 'Phone', 'bar.password': 'Sign in with: {login} / {password}', 'bar.reset': 'Start over', 'bar.open': 'Settings of the mock-up', 'bar.invite': 'Invitation', 'bar.signin': 'Sign in', 'bar.reviewOne': 'One proposal', 'bar.settle': 'Settle', 'bar.person': 'One person',
  'role.admin': 'Administrator', 'role.editor': 'Editor', 'role.viewer': 'Viewer',
  'look.base': 'Default', 'look.album': 'Album', 'look.branches': 'Branches',
}

const TEXTS = { hu, en }
export type Text = (key: TextKey, vars?: Record<string, string | number>) => string

export function useText(): Text {
  const { lang } = useSettings()
  return useMemo(() => (key, vars) => {
    const plain = lang === 'en' && vars?.n === 1 ? TEXTS.en[key].replace(/\b(photo|change|question|proposal|decision|character|day|hour|year)s\b/, '$1').replace(' are ', ' is ') : TEXTS[lang][key]
    return plain.replace(/\{(\w+)\}/g, (whole, name) => String(vars?.[name] ?? whole))
  }, [lang])
}

/** Hungarian says 1930-as but 1950-es: the ending follows the vowels of the number. */
export function decadeName(t: Text, lang: string, decade: number): string {
  if (lang !== 'hu') return t('events.decade', { n: decade })
  const tens = decade % 100
  const ending = decade === 2000 ? 'es' : tens === 0 || [20, 30, 60, 80].includes(tens) ? 'as' : 'es'
  return `${decade}-${ending} évek`
}
