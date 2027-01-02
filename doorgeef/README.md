# Doorgeefpunt: delen met een link

De docent tikt op "Deel met collega" en krijgt een link. De collega opent die en vergelijkt meteen. De oordelen komen vanzelf bij de docent terug. Besluit van de eigenaar, 2 januari 2027. Dit is de enige dienst die de app gebruikt; zonder deze dienst werkt alles behalve de link, en delen kan dan met een bestand.

## Hoe het werkt

1. De browser van de docent maakt dezelfde inhoud als het deelbestand (`datasetToShare` in `exportImport.ts`): geen bestandsnamen, geen oordelen, geen cijfers. Die wordt ingepakt met gzip, versleuteld en in stukken verstuurd.
2. De link is `https://loumeister.github.io/comparatief-beoordelen/#deel=<geheim>`. Alles achter `#` stuurt een browser niet mee naar een server.
3. De browser van de collega haalt de stukken op, ontsleutelt ze en opent ze langs dezelfde weg als een deelbestand (`openDataset`).
4. De browser van de collega stuurt het eigen werk vanzelf versleuteld terug: kort na de laatste keuze, en meteen als de ronde klaar is of de pagina uit beeld gaat. Elke nieuwe versie vervangt de vorige.
5. Opent de docent de app, dan haalt die de antwoorden op en staat er op het startscherm "Robin is klaar. 14 oordelen staan klaar." Ze tellen pas mee na een tik op "Voeg toe". Dan gaan ze langs dezelfde weg als een teruggestuurd bestand (`importDataset(file, into)`), dus dubbel binnenkomen telt niet dubbel.

Die ene tik is een bewuste keuze. Wie de link heeft, kan iets insturen; zonder tik zou dat ongemerkt cijfers veranderen. Is de collega nog bezig, dan heet de knop "Voeg nu al toe": met een half deel denkt de app dat alle beoordelaars er zijn, en laat ze de docent de rest doen (`getProgress`).

Delen zonder dat er iets veranderde, geeft dezelfde link. Na een wijziging komt er een nieuwe doos; de oude blijft werken en antwoorden geven. "Trek de link in" en het verwijderen van de opdracht gelden voor alle dozen van die opdracht.

## Sleutels

- Geheim in de link: 32 willekeurige bytes. Met HKDF-SHA-256 volgen daaruit, met een eigen label: het adres van de doos (16 bytes), het leesbewijs (32 bytes), de sleutel voor de teksten en de sleutel voor de antwoorden.
- De dienst krijgt het adres en het leesbewijs. Daaruit is het geheim niet terug te rekenen. Van het leesbewijs en het beheerbewijs bewaart de dienst alleen de SHA-256.
- Beheerbewijs: 32 willekeurige bytes, alleen in de browser van de docent. Nodig om de doos te vullen, antwoorden op te halen en in te trekken. Het staat in `localStorage` en nooit in een back-up of deelbestand. Antwoorden komen dus alleen binnen in de browser waarin de link is gemaakt.
- AES-256-GCM, een nieuwe willekeurige nonce per stuk. Meegetekend worden de soort, het nummer en het totaal, zodat de dienst geen stukken kan verwisselen of ongemerkt weglaten. Een antwoord achterhouden kan de dienst wel.
- Elke collega krijgt een eigen antwoordvak met een willekeurig nummer.

## Wat de dienst bewaart

Per doos één Durable Object met `jurisdiction("eu")`, dus opgeslagen en verwerkt in de EU: de versleutelde stukken, per collega het laatste versleutelde antwoord, de twee hashes, de grootte en de vervaldatum. Eén los object, het register, houdt per doos het adres, de grootte en de vervaldatum bij om de ruimte te bewaken. De dienst schrijft geen logboek. Cloudflare ziet bij elk verzoek wel het IP-adres, de tijd en de grootte; het eerste stuk van dat verzoek kan buiten de EU lopen.

Na 30 dagen wist een alarm alles. Na "Trek de link in" is de inhoud meteen niet meer op te halen; alleen een leeg merkteken blijft tot de vervaldatum, zodat niemand dezelfde link opnieuw kan vullen. Cloudflare kan van verwijderde gegevens nog 30 dagen een versleutelde herstelkopie hebben.

## Grenzen

`GRENS` in `worker.js` is de bron.

| Wat | Grens |
|---|---|
| Inhoud van een doos | 40 MB, in stukken van 1 MB |
| Antwoord | 256 KB per collega, 10 collega's per doos |
| Alle dozen samen | 3,8 GB en 1000 dozen; dozen boven 5 MB tot 3 GB, zodat er ruimte blijft voor opdrachten zonder foto's (gratis laag: 5 GB) |
| Nieuwe dozen | 300 en 1 GB per dag samen, en 10 per minuut per IP-adres (bij benadering) |
| Bewaren | 30 dagen; een doos die niet af komt 1 uur |

Dit draait op Workers Free. Boven een grens van die laag geeft Cloudflare een fout en geen rekening. Zet het account dus niet op een betaald plan. Misbruik kan de link tot 30 dagen onbruikbaar maken, maar kost niets; het bestand blijft werken.

## Dreigingsbeeld

| Wie | Kan | Kan niet, of wat we doen |
|---|---|---|
| Cloudflare, of wie in de opslag komt | Zien dat er een doos is, hoe groot, wanneer en vanaf welk IP-adres; dozen of antwoorden weigeren, achterhouden of wissen | Teksten, titel, namen of oordelen lezen of ongemerkt veranderen |
| Wie de link heeft (ook het chatprogramma) | De teksten lezen en een antwoord insturen | Hetzelfde geldt nu voor het bestand. De docent kan de link intrekken. Niets telt mee zonder tik van de docent, en bij een naam die al voorkomt waarschuwt de app. Eindoordelen, tijden in de toekomst en opmerkingen onder andermans kenmerk worden genegeerd |
| Wie een kwaadaardige link stuurt | Een verzonnen opdracht laten openen | Alleen bekende velden van de goede soort (`readShared`), DOMPurify, alleen jpeg, geen oordelen; uitgepakt hooguit 120 MB. Het wordt nooit samengevoegd met een opdracht die niet uit dezelfde browser kwam |
| Een vreemde op internet | Dozen maken tot de grens | Geen kosten; zie Grenzen |
| Wie GitHub Pages of de repository beheert | De app zelf veranderen | Dat kan nu ook al |

Intrekken haalt niet terug wat een collega al heeft geopend: dat staat in diens browser.

## Privacy in gewone taal

Leerlingteksten blijven persoonsgegevens, ook versleuteld. Wie de link gebruikt, zet ze tijdelijk bij Cloudflare, onleesbaar voor wie alleen bij die opslag kan: de sleutel staat in de link. Stuur je de link via Teams, WhatsApp of mail, dan kan die dienst de link wel zien. De school blijft verantwoordelijk; of dit mag, kan per school verschillen. Daarom vraagt de app het eerst, in één venster met "Maak link" en daarnaast "Liever een bestand". Er gaat niets weg voordat de docent op "Maak link" klikt.

## Verzoeken

Alle adressen beginnen met `/v1/<adres>`. Bewijzen gaan in `Authorization: Bearer`. CORS staat open voor elk webadres: er zijn geen cookies, en zonder bewijs is er niets te halen.

| Verzoek | Bewijs | Doet |
|---|---|---|
| `POST /v1/<adres>` `{stukken, bytes, lezen, beheer}` | – | Maakt een doos als die er nog niet is; reserveert de ruimte |
| `PUT /v1/<adres>/stuk/<n>` | beheer | Zet een stuk neer, zolang de doos niet compleet is |
| `GET /v1/<adres>` | lezen | Aantal stukken en vervaldatum; 404 als de doos niet compleet, ingetrokken of verlopen is |
| `GET /v1/<adres>/stuk/<n>` | lezen | Een stuk |
| `PUT /v1/<adres>/antwoord/<vak>?versie=<n>` | lezen | Zet of vervangt een antwoord; 409 bij een oudere versie |
| `GET /v1/<adres>/antwoorden` | beheer | Welke antwoorden er zijn, met hun versie |
| `GET /v1/<adres>/antwoord/<vak>` | beheer | Een antwoord |
| `DELETE /v1/<adres>` | beheer | Trekt in en wist |

## Lokaal draaien

```sh
cd doorgeef && npx wrangler@4 dev --ip 127.0.0.1 --port 5182 --var LOKAAL:1
VITE_RELAY_URL=http://127.0.0.1:5182 npm run dev   # in de hoofdmap
```

`LOKAAL` slaat de EU-beperking over, want die bestaat lokaal niet. Zet die waarde nooit in `wrangler.jsonc`. De tests draaien dezelfde `worker.js` op de SQLite van Node (`src/lib/__tests__/relay-service.ts`).

## Uitrollen

Cloudflare rolt uit vanuit `main`: Workers Builds, hoofdmap `doorgeef`, opdracht `npx wrangler@4 deploy`, zonder builds voor andere branches. Het adres van de dienst staat in `src/lib/relay.ts`. Is dat leeg, dan biedt de app alleen het bestand aan.

Dozen leven 30 dagen en links blijven zo lang in omloop. Verander de vorm van de inhoud of de sleutels dus alleen met een nieuw nummer in het pad (`/v1/`) en in de labels.
