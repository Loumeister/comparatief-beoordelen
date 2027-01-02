// Doorgeefpunt voor "Deel met collega". Ziet alleen versleutelde stukken; ontwerp en grenzen staan in README.md.
const MB = 1024 * 1024;
const DAG = 86_400_000;
const STUK = MB + 28; // nonce (12) en controlegetal (16) erbij
const ANTWOORD = MB / 4;
const COLLEGAS = 10;
const ANTWOORDEN = COLLEGAS * ANTWOORD; // wordt bij elke doos mee gereserveerd
const UPLOAD_TIJD = DAG / 24;
export const GRENS = {
  doos: 40 * MB,
  groot: 5 * MB, // grotere dozen laten ruimte over voor opdrachten zonder foto's
  totaalGroot: 3000 * MB,
  totaal: 3800 * MB, // de gratis laag heeft 5 GB
  dozen: 1000,
  perDag: 300,
  bytesPerDag: 1000 * MB,
  dagen: 30,
};

const KOPPEN = {
  "Access-Control-Allow-Origin": "*", // geen cookies; zonder bewijs is er niets te halen
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
};
const json = (inhoud, status = 200) => Response.json(inhoud, { status, headers: KOPPEN });
const fout = (status) => json({ fout: status }, status);
const bytes = (inhoud) => new Response(inhoud, { headers: { ...KOPPEN, "Content-Type": "application/octet-stream" } });
const isHash = (waarde) => typeof waarde === "string" && /^[0-9a-f]{64}$/.test(waarde);
const sha256 = async (tekst) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tekst)))].map((b) => b.toString(16).padStart(2, "0")).join("");

const PAD = /^\/v1\/[\w-]{22}(?:\/(?:stuk\/\d{1,2}|antwoorden|antwoord\/[\w-]{22}))?$/;

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: KOPPEN });
    const { pathname } = new URL(request.url);
    if (!PAD.test(pathname)) return fout(404);
    if (request.method === "POST" && env.NIEUW) {
      const { success } = await env.NIEUW.limit({ key: request.headers.get("CF-Connecting-IP") ?? "" });
      if (!success) return fout(429);
    }
    // De inhoud gaat ongelezen door: de Worker heeft maar 10 ms rekentijd per verzoek
    return inEu(env, "DOOS", pathname.split("/")[2]).fetch(request);
  },
};

/** LOKAAL staat alleen bij `wrangler dev`: dat kent de EU-beperking niet */
function inEu(env, soort, naam) {
  const eu = env.LOKAAL ? env[soort] : env[soort].jurisdiction("eu");
  return eu.get(eu.idFromName(naam));
}

/** Eén gedeelde opdracht */
export class Doos {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.env = env;
  }

  /** undefined: nooit gemaakt. De tabellen ontstaan pas bij het maken, zodat een verzoek aan een willekeurig adres niets opslaat. */
  lees() {
    const bestaat = this.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'doos'").toArray().length > 0;
    return bestaat ? this.sql.exec("SELECT * FROM doos").toArray()[0] : undefined;
  }

  schrijf({ lezen, beheer, stukken, bytes, vervalt, ingetrokken }) {
    this.sql.exec("CREATE TABLE IF NOT EXISTS doos (lezen TEXT, beheer TEXT, stukken INTEGER, bytes INTEGER, vervalt INTEGER, compleet INTEGER, ingetrokken INTEGER)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS stuk (nr INTEGER PRIMARY KEY, inhoud BLOB)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS antwoord (vak TEXT PRIMARY KEY, versie INTEGER, inhoud BLOB)");
    this.sql.exec("INSERT INTO doos VALUES (?, ?, ?, ?, ?, 0, ?)", lezen, beheer, stukken, bytes, vervalt, ingetrokken);
  }

  register(method, inhoud) {
    return inEu(this.env, "REGISTER", "register").fetch("https://register/", { method, body: JSON.stringify(inhoud) });
  }

  async fetch(request) {
    const url = new URL(request.url);
    const [, , adres, wat, naam] = url.pathname.split("/");
    const { method } = request;
    if (method === "POST" && !wat) return this.maak(request, adres);

    const bewijs = await sha256((request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
    const max = wat === "stuk" ? STUK : ANTWOORD;
    let inhoud;
    if (method === "PUT") {
      if (!(Number(request.headers.get("Content-Length")) <= max)) return fout(413);
      inhoud = await request.arrayBuffer();
      if (inhoud.byteLength === 0 || inhoud.byteLength > max) return fout(413);
    }
    // Pas lezen als alles binnen is: intussen kan de link zijn ingetrokken
    const doos = this.lees();
    if (!doos || doos.ingetrokken || doos.vervalt <= Date.now()) return fout(404);
    const beheert = bewijs === doos.beheer;
    if (!beheert && bewijs !== doos.lezen) return fout(403);

    if (method === "DELETE" && !wat) return beheert ? this.trekIn(doos, adres) : fout(403);
    if (method === "PUT" && wat === "stuk") return beheert ? this.zetStuk(doos, adres, Number(naam), inhoud) : fout(403);
    if (!doos.compleet) return fout(404);
    if (method === "GET" && !wat) return json({ stukken: doos.stukken, vervalt: doos.vervalt });
    if (method === "GET" && wat === "stuk") return this.geef("SELECT inhoud FROM stuk WHERE nr = ?", Number(naam));
    if (method === "PUT" && wat === "antwoord") return this.zetAntwoord(naam, Number(url.searchParams.get("versie")), inhoud);
    if (!beheert) return fout(403);
    if (method === "GET" && wat === "antwoorden") return json(this.sql.exec("SELECT vak, versie FROM antwoord").toArray());
    if (method === "GET" && wat === "antwoord") return this.geef("SELECT inhoud FROM antwoord WHERE vak = ?", naam);
    return fout(405);
  }

  geef(vraag, sleutel) {
    const [rij] = this.sql.exec(vraag, sleutel).toArray();
    return rij ? bytes(rij.inhoud) : fout(404);
  }

  async maak(request, adres) {
    const tekst = await request.text();
    let v;
    try { v = JSON.parse(tekst.slice(0, 1000)); } catch { return fout(400); }
    if (!isHash(v?.lezen) || !isHash(v.beheer) || !Number.isSafeInteger(v.bytes) || !Number.isSafeInteger(v.stukken)) return fout(400);
    if (v.bytes < 1 || v.stukken !== Math.ceil(v.bytes / STUK)) return fout(400);
    if (v.bytes > GRENS.doos) return fout(413);
    const vervalt = Date.now() + UPLOAD_TIJD;
    const mag = await this.register("POST", { adres, bytes: v.bytes + ANTWOORDEN, vervalt });
    if (!mag.ok) return fout(mag.status);
    // Ging het eerste antwoord verloren, dan vraagt dezelfde docent het nog eens
    const doos = this.lees();
    if (doos) return doos.beheer === v.beheer && !doos.ingetrokken ? json({}) : fout(409);
    this.schrijf({ ...v, vervalt, ingetrokken: 0 });
    await this.ctx.storage.setAlarm(vervalt);
    return json({}, 201);
  }

  async zetStuk(doos, adres, nr, inhoud) {
    if (doos.compleet) return json({ vervalt: doos.vervalt });
    if (nr >= doos.stukken) return fout(400);
    const [{ al }] = this.sql.exec("SELECT COALESCE(SUM(LENGTH(inhoud)), 0) AS al FROM stuk WHERE nr <> ?", nr).toArray();
    if (al + inhoud.byteLength > doos.bytes) return fout(413);
    this.sql.exec("INSERT OR REPLACE INTO stuk VALUES (?, ?)", nr, inhoud);
    const [{ n }] = this.sql.exec("SELECT COUNT(*) AS n FROM stuk").toArray();
    if (n < doos.stukken) return json({});
    const vervalt = Date.now() + GRENS.dagen * DAG;
    const mag = await this.register("POST", { adres, bytes: doos.bytes + ANTWOORDEN, vervalt });
    if (!mag.ok) return fout(mag.status);
    this.sql.exec("UPDATE doos SET compleet = 1, vervalt = ?", vervalt);
    await this.ctx.storage.setAlarm(vervalt);
    return json({ vervalt });
  }

  zetAntwoord(vak, versie, inhoud) {
    if (!Number.isSafeInteger(versie) || versie < 1) return fout(400);
    const rijen = this.sql.exec("SELECT vak, versie FROM antwoord").toArray();
    const eerder = rijen.find((r) => r.vak === vak);
    if (!eerder && rijen.length >= COLLEGAS) return fout(429);
    if (eerder && eerder.versie >= versie) return fout(409); // een ouder verzoek dat later aankomt
    this.sql.exec("INSERT OR REPLACE INTO antwoord VALUES (?, ?, ?)", vak, versie, inhoud);
    return json({});
  }

  async trekIn(doos, adres) {
    this.sql.exec("UPDATE doos SET ingetrokken = 1");
    await this.ctx.storage.deleteAll(); // ook het alarm
    // Het lege merkteken voorkomt dat iemand dezelfde link opnieuw vult
    this.schrijf({ ...doos, ingetrokken: 1 });
    await this.ctx.storage.setAlarm(doos.vervalt);
    await this.register("DELETE", { adres });
    return json({});
  }

  /** Vervallen: alles weg. De regel in het register vervalt op hetzelfde moment vanzelf. */
  async alarm() {
    const doos = this.lees();
    if (doos && doos.vervalt > Date.now()) return this.ctx.storage.setAlarm(doos.vervalt);
    await this.ctx.storage.deleteAll();
  }
}

/** Houdt bij hoeveel ruimte er in gebruik is. Eén regel per doos, zodat herhalen niets uitmaakt. */
export class Register {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS doos (adres TEXT PRIMARY KEY, bytes INTEGER, vervalt INTEGER)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS dag (dag INTEGER PRIMARY KEY, dozen INTEGER, bytes INTEGER)");
  }

  async fetch(request) {
    const { adres, bytes: grootte, vervalt } = await request.json();
    if (request.method === "DELETE") {
      this.sql.exec("DELETE FROM doos WHERE adres = ?", adres);
      return json({});
    }
    const nu = Date.now();
    this.sql.exec("DELETE FROM doos WHERE vervalt <= ?", nu);
    if (this.sql.exec("SELECT 1 FROM doos WHERE adres = ?", adres).toArray().length) {
      this.sql.exec("UPDATE doos SET vervalt = MAX(vervalt, ?) WHERE adres = ?", vervalt, adres);
      return json({});
    }
    const dag = Math.floor(nu / DAG);
    const [vandaag = { dozen: 0, bytes: 0 }] = this.sql.exec("SELECT dozen, bytes FROM dag WHERE dag = ?", dag).toArray();
    const [alle] = this.sql.exec("SELECT COUNT(*) AS dozen, COALESCE(SUM(bytes), 0) AS bytes FROM doos").toArray();
    const ruimte = grootte > GRENS.groot ? GRENS.totaalGroot : GRENS.totaal;
    if (alle.dozen >= GRENS.dozen || alle.bytes + grootte > ruimte || vandaag.dozen >= GRENS.perDag || vandaag.bytes + grootte > GRENS.bytesPerDag) return fout(507);
    this.sql.exec("DELETE FROM dag WHERE dag < ?", dag);
    this.sql.exec("INSERT OR REPLACE INTO dag VALUES (?, ?, ?)", dag, vandaag.dozen + 1, vandaag.bytes + grootte);
    this.sql.exec("INSERT INTO doos VALUES (?, ?, ?)", adres, grootte, vervalt);
    return json({});
  }
}
