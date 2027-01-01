# PROJECT_CONTEXT – MediaLab / ConnectHub

Les dette først i hver økt. Hold det kort; oppdater ved viktige endringer og før økten avsluttes. Ikke gjett: sjekk `git status` og relevante filer.

## Prosjektet
Media Lab = verktøy for menigheter (Loop Studio, Thumbnail Studio, Photo Design, Motion Design, Isolate, Mockups). ConnectHub = videreutviklingen med innlogging, menigheter, delte filer, admin og tilbakemeldinger. Brukeren skriver norsk.

## Struktur (hvor ting ligger)
- `web/` – ny React-app (React 19 + TS + Vite), servert på `/app/`. Gamle `.dc.html`-sider i `media-lab/` sender 307 til `/app/`.
  - `src/app/` skall: `AppShell`, `Feedback.tsx` (tilbakemeldingsknapp, skjema, markering `Picker`), `AccountMenu`.
  - `src/features/<verktøy>/` verktøyene; `src/features/admin/` admin (innboks for tilbakemeldinger: `Feedback.tsx`).
  - `src/services/` tjenester (eneste vei til backend); bare adaptere kjenner Supabase.
  - `src/shared/feedback/` tilbakemelding: `layout.ts` (trygt omriss av siden), `LayoutPreview.tsx` (miniatyr i admin), `context.ts` (`elementInfo`, teknisk kontekst), `LayoutPreview.mount.tsx` (bare for e2e).
- `media-lab/` – gammel app + server (`server/`, `api/`, `middleware.js`, `vercel.json`). Vercel bygger herfra.
- `supabase/migrations/` – additive migreringer. Tilbakemeldinger: `20261003100000_feedback.sql` (`submit_feedback`, grense `p_marked` ≤ 4000 byte).
- `docs/` – planer, runbooks, testlogg.

## Arkitektur og valg
- Grener: `connecthub` = utvikling (Preview → Supabase dev `uatpdmhnwwjgzlxaucsx`); `main` = produksjon (auto-deploy). Prod-DB `cmuienhheklcgtfmpvbe` krever godkjenning per steg.
- Utgivelse: push `connecthub` → CI (checks, e2e) → release-gate → bot-PR til `main` → **merge bare med brukerens godkjenning**. Etter merge: rebase på `origin/connecthub` før neste push.
- Tester: `cd web && npm run check` (typecheck, oxlint, vitest, build). E2E: `npx playwright test <spec>` (prosjekter `desktop`, `mobil`; dev-server 5181 uten backend – tilbakemeldingsknappen monteres via `LayoutPreview.mount.tsx`).
- Tilbakemeldingsmarkering: Alt+Shift+M; `marked` = {mode, rect %, px, viewport, scroll, element, layout}. Layout = rader `"k x y w h|etikett"` i promille, budsjett ≤ 3000 byte og alltid under 4000 totalt.

## Skyprosjekter (Campaign)
- IndexedDB er alltid arbeidskopien. `web/src/services/projects/cloud-sync.ts` synkroniserer mot `cloud_projects` (migrering `20261203100000`), `features/campaign-studio/cloud-codec.ts` deler kampanjen i deler, `cloud.ts` styrer når, `CloudUi.tsx` er skjermene.
- Skykoblingen (`env.cloud`) endres bare av synkroniseringen (`setCloud`, `saveIfRev` med `cloud`); `putIf` beholder den lagrede ellers.
- Filoversikten (`CampaignFiles.tsx`, regler i `files.ts`, handlinger i `file-ops.ts`) viser kampanjene på enheten og i skyen som én liste: steder, mapper (navneliste i `settings`-nøkkelen `campaign.folders`, mappen på hver kampanje i dokumentet), søk, sortering, rutenett/liste, flervalg, høyreklikk, taster, ramme og dra og slipp. Mappen hører til eieren; delte kampanjer vises utenfor mapper hos andre. Egne skykampanjer slettes til papirkurven i skyen, og kopien her fjernes først når `safeToDrop` bekrefter at alt er lastet opp.
- Filoversikten er felles for Campaign, Photo, Thumbnail og Motion (`web/src/features/file-browser/FileBrowser.tsx`, regler i `rows.ts`, `use-files.ts` for kjøring og dra og slipp). Verktøyet gir rader, tekster og handlinger: `CampaignFiles.tsx`, `photo-design/Projects.tsx` (kategoriene er gruppene), `thumbnail-studio/AllTemplates.tsx` (kategoriene, høyst fem maler i hver) og `motion-design/Projects.tsx` (mapper i `settings`-nøkkelen `motion.folders`, ikke i prosjektet). Skyen finnes bare i Campaign.
- Papirkurven på enheten (`trash.tsx` i samme mappe, `ProjectService.trash/listTrash/restore/purge`): et slettet prosjekt blir liggende i `projects` med `trashedAt`, og resten av appen ser det som slettet. Listen over hvilke ligger i `settings`-nøkkelen `projects.trash`. Tømmes etter 30 dager når oversikten åpnes. Bildene regnes som i bruk til papirkurven er tømt. Campaign viser den sammen med papirkurven i skyen. Ny opprydding som leser alle prosjekter, må ta med `listTrash`. Versjonene i Campaign lastes aldri opp: `controller.remove(id, true)` legger derfor en kopi med versjoner i papirkurven i stedet for å fjerne den, `CloudSync.fetch` henter den tilbake når kampanjen åpnes fra skyen igjen, og slettet både i skyen og her vises som én rad.
- Bilder beholder `m:<id>`; skydokumentet har et medieregister (hash, og fil-ID i Fellesmappe når brukeren har valgt det).
- Skjult til databasen har funksjonene (`probe`). Ingen prøveperiode: når migreringen er kjørt i en database, gjelder det alle som bruker den.
- Tester: `src/services/projects/cloud-sync.test.ts` (ekte SQL i PGlite) og `npx playwright test -c e2e-sky/playwright.config.ts` (to brukere, flere «PC-er», uten ekte database).

## Status
- **Gjennomgang av hele appen som vanlig bruker (web/, 2027-01-01, i den samlede runden etter utgivelse 80):** tester i `e2e/bruker-forventning.spec.ts`.
  - Tekst: ny tekst i Photo, Thumbnail og Motion åpner skrivefeltet med en gang på PC (`onNewText`, `writeNew`; bare når midten av bildet vises, `shared/lib/in-view.ts`). Escape beholder det som er skrevet, Angre tar det bort. Mobil: ny tekst åpner «Rediger»/«Egenskaper».
  - Dialoger: `shared/lib/dialog-keys.ts` (`useDialogKeys`) gir fokus, Tab, Escape og fokus tilbake; `data-dialog-focus` på feltet som skal markeres. Enter lagrer i «Lagre mal», men aldri for en mal delt med menigheten.
  - Flater som ligger oppå startsidene uten å være glass, merkes `data-ml-solid`.
  - Campaign: «+ Legg til side» og «Eksporter» øverst til høyre; hefter får «Hefte til bretting» som forvalg.
  - Ikke prøvd: ekte iPhone/Safari, innlogget bruk.
- **Ny hovedside med innlogging (media-lab/ og web/, 2027-01-01, i den samlede runden etter utgivelse 80):** `/login` er en hovedside om appen med video, verktøy, prisforespørsel og innloggingspanel. «Gå til forsiden» i toppmenyen og kontomenyen (lagrer først), og utlogging fra appen ender på hovedsiden. Ingen databaseendring. Prøvd mot falske svar, ikke ekte innlogging, e-post eller iPhone/Safari.
- **Tekst og undertekst bak personen i video i Motion (web/, 2027-01-01, i den samlede runden etter utgivelse 80):** valget «Foran / Bak personen» på tekst og undertekst (`behind`, mangler = foran som før) og stilen «Bak personen» i `SUBLOOKS`. MODNet (Apache 2.0, samme fil som «Person») i egen tråd: `engine/person.worker.ts`, `person-client.ts`, rene funksjoner i `person.ts`, jobben i `person-masks.ts`. Maskene hører til kildefil og kildetid (30 bilder/s, lengste side 640), lagres i IndexedDB `motionmask@<bruker>` og kan alltid lages på nytt. `behindPerson` i `render.ts` slår opp på videoens faktiske tid, så forhåndsvisning og eksport er like; eksporten venter på maskene, og mangler de, ligger teksten foran. Uten WebGPU brukes mindre bilde, og mer enn 20 s startes ikke av seg selv (60 s med). Ekte modell: `e2e-real/motion-person.spec.ts` (GitHub). Bare personer, ikke gjenstander. Ikke prøvd: Safari/iPhone.
- **Mange samtidige brukere (i testversjonen, ikke publisert):** bilder fra skyen huskes i nettleseren (`services/file-cache.ts`, tømmes ved utlogging), bildevelgeren henter miniatyrer etter hvert og originalen først ved valg, grunnoppsett og delte looper hentes bare på nytt når versjonen er ny, lesende kall prøves på nytt ved forbigående feil (`services/retry.ts`), lange lister hentes i sider på 1000. Migrering `20261230190000_many_users.sql` (raskere tilgangsregler, to indekser i loggen, `church_settings_head`, bilder i bruk låses ved lagring) er kjørt i connecthub-dev 2027-01-01, **ikke i produksjon** (krever eget ja); klienten virker også uten den. Tilbakeføring: `supabase/checks/rollback_20261230190000.sql`.
- **Runde etter utgivelse 79 (publisert 2027-01-01 i utgivelse 80, `main` a8c8f7e):** undertekster i Motion med tolv stiler og merking av ordet som sies, mobilrettelser (eksport, lagring på iPhone, liggende Motion), og i Photo tekst foran, bak objekt eller av, med bedre utklipp av folk. Ikke prøvd: ekte iPhone/Safari.
- **Undertekster i Motion: stiler, plassering og ordtakt (web/, 2027-01-01, publisert i utgivelse 80):** `engine/subs.ts` (rene funksjoner og `SUBLOOKS`), `drawCaption` i `engine/render.ts`, `SubLooks.tsx`. Alle nye felt i `SubStyle`/`Sub` er valgfrie; uten dem brukes den gamle tegningen (`plainSubs`), så gamle prosjekter er like. Ord og linjer deles når bildet tegnes, aldri i prosjektet. `Sub.w` er ordtidene fra Whisper (`<modell>_timestamped`, reserve: tid per setning og anslåtte ord); `retime`/`retext`/`cutSub` holder dem riktige ved redigering. Ikke prøvd: Safari/iPhone.
- **Nytt utseende, neste trinn (web/, publisert 2027-01-01 i utgivelse 79, `main` 8542fda):** toppmenyen på forsiden uten ramme, større «Fortsett der du slapp», Photo Design i samme stil som forsiden (`shared/ui/LiquidGlass.tsx`, `data-ml-onebar`), og helt stille bakgrunn bak panelene i Motion, Thumbnail, Loop, Mockups og Isolate (`shared/ui/WorkspaceBackdrop.tsx`, e2e `backdrop-still`). Hefter, lysbilder og filtypene under følger med. Nettlesertestene har grense 90 min i CI. Ikke prøvd: Safari/iPhone.
- **Hefter, lysbilder og flere filtyper (web/, 2026-12-31, i `connecthub`):**
  - Photo åpner HEIC, PDF og PSD med lag (`shared/file-open/`, biblioteker i `media-lab/build/vendor.js`), fast tekstbredde (`TextLayer.bw`, `wrapText`) og klonepensel (`shared/paint/clone.ts`).
  - Campaign: «Hefte» og «Lysbilder fra tekst» (`make-pages.ts`), visning med projektorvindu (`Presenter.tsx`), eksport til samlet PDF, hefte til bretting (`shared/export/pages-pdf.ts`) og PowerPoint (`shared/export/pptx.ts`).
  - Motion: eksport uten WebCodecs spiller videoen og holder forrige bilde i stedet for å blinke.
  - Ikke prøvd: Safari/iPhone, ekte PowerPoint, projektor og skriver, store filer fra ekte telefoner og Photoshop.
- **Det som manglet fra planene (web/, 2026-12-31, på egen gren `claude/project-thread-oc4uep`, ikke publisert):**
  - Bilder som mangler på enheten: `features/missing-media/` (liste og «Velg bilde» i Campaign, Photo og Thumbnail). Bildet legges inn igjen under samme ID (`assets.adopt`), så prosjektet ikke endres. En annen fil enn den som mangler, krever et ja.
  - Prosjektfil (`.mlproj`) for Campaign: `CAMPAIGN_SCHEMA.forPackage` henter versjonene fra versjonslageret, `reidentify` gir kopien ny ID. Grensen for `manifest.json` er 256 MB både ved eksport og import.
  - Eldre tekst som får ny stil, flyttes så grunnlinjen står stille: `components/text/baseline.ts`, `convertShift` (Photo), `convertPlace` (Thumbnail). Bredden brukeren selv har satt, tåler fontbytte (`stretchSrc`, `components/text/font-width.ts`).
  - Forløp, mønster, stipling, skygge, uskarphet og bokstavhøyde kan redigeres (`shared/paint/`, `ctrl-defs.ts`, `Props.tsx`). `features/editor-skapbar.test.ts` feiler når en ny mal bruker noe editoren ikke kan lage.
  - Mockups som popup (`features/mockups/MockupPopup.tsx`) fra Photo og Campaign. Designforslag og menighetens farger og fonter i Campaign (`brand-pick.ts`; ID-en får `BRAND_MARK` og en kort sum av profilen). Favoritter i malbiblioteket (`shared/templates/favorites.ts`, localStorage).
  - Regresjonsporten har fasit for Linux (`chromium-linux`): `cd web && ML_CHROMIUM=/opt/pw-browsers/chromium LC_ALL=C.UTF-8 REG_BASE=origin/connecthub npx playwright test -c e2e-regresjon/regresjon.config.ts --project=chromium` (ca. 3 min). Fasiten gjelder maskiner med samme rasterisering (proben i filen sier fra), så den kjøres ikke i CI. Ny fasit lages fra umodifisert `connecthub`, aldri fra egen gren.
- **Krasj og tap av arbeid (web/, på egen gren, ikke publisert):** bygger på kopier/lim inn-rettelsene.
  - Lagring: `written()` venter til skrivingen er fullført (full lagring), `liveDatabase`/`onLive` åpner databasen på nytt når nettleseren har brutt forbindelsen (`infrastructure/idb/idb.ts`).
  - Video og Loop: nødlager i localStorage (`features/cloud-projects/rescue.ts`, merket med bruker), revisjonskontroll mellom faner (andres versjon overskrives aldri: «… (min versjon)» / «… (fra en annen fane)» på Disk), oppdatering ved fokus. Editoren bruker `LoopRepo.putDisk`, ikke `setDisk` med en gammel liste.
  - Skallet: feilet lagring stopper utgang, utlogging og «Oppdater nå» til brukeren har svart. `lifecycle.save` skal kaste når arbeidet fortsatt er ulagret.
  - `app/heal.ts`: en del som ikke lar seg hente, laster aldri siden på nytt over åpent arbeid; det innebygde skriptet slås av når appen har startet.
  - Tester: `e2e/krasj.spec.ts`, `samtid.test.ts`, `controller-samtid.test.ts`, `idb.test.ts`, `heal.test.ts`. Safari/iPhone ikke verifisert.
- **Dropbox og mapper (web/, på egen gren, ikke publisert):** «Dine medier» har mapper (`Asset.folder`, navnelisten i `settings`-nøkkelen `media.folders`; bare i nettleseren, ingen ny databaseversjon) og visningen «Dropbox». Filer har `#/filer/dropbox`. Begge bruker `features/dropbox/DropboxPanel.tsx`. Serveren har fått `dropbox.createFolder`, `dropbox.move` og `dropbox.remove`: overskriver aldri, og appen spør før sletting. Testet med falske svar, ikke mot ekte Dropbox.
**Ferdig (i produksjon via PR #35, b43d1de):** miniatyr av siden (TB-53E3CF), global markering, delte maler i Photo Design.
**I produksjon via PR #36 (merge de4eeba, 2026-11-08; Release verify grønn, version.json = de4eeba):**
- TB-7D30CC: skjemaet kan scrolles under markering.
- TB-1591A7: grunnoppsett-banneret i Loop flyttes ned på mobil (`loop-studio/Page.module.css`, `LoopStudio.tsx`).
- Forhåndsvisning i innboksen: skjemaet holdes utenfor omrisset, plassbudsjett mot 4000-grensen, ryddig miniatyr (etiketter bare når de får plass, rammen øverst med elementnavn), omtrentlig side for saker uten omriss i stedet for tom ramme (`LayoutPreview.tsx`, `layout.ts`, `app/Feedback.tsx`, `admin/Feedback.tsx`, `admin/texts.ts`).
- Tester: `e2e/feedback-verify.spec.ts` (ny), `e2e/feedback-preview.spec.ts` (utvidet).
**Forhåndsvisning med den ekte siden** (merget til `main` 2026-11-09 sammen med lastefarten)
- Innboksen viser den ekte appen i en ramme i skrivebeskyttet modus (`web/src/shared/feedback/LivePreview.tsx`, `web/src/app/preview.ts`, `web/src/app/preview-services.ts`): ingen backend, nøytrale plassholdere, localStorage i minnet, egne midlertidige IndexedDB-baser, bare GET av egne filer, ingen klikk.
- Bygges fra sakens felt (app, side, visning, rolle, vindu, scroll, markering) + `marked.ui` (visning uten adresse, f.eks. «edit»; register i `shared/feedback/views.ts`). Eldre saker: visningen velges etter det markerte elementet. Omrisset (`layout`) er bare reserve, maks 1500 byte.
- Lastefart: én lasting per sak (også «Forstørr»: samme ramme), venting på endringer i siden (MutationObserver, ingen faste pauser), nye saker har `ui: ''` for startvisningen (ingen prøving), eldre saker prøver start/redigering parallelt, Loop åpnes uten demo, ingen oppdaterings-/installasjonskort i rammen. Klar når `main` finnes og ingen `[data-spinner]` vises. Målt (utviklingsserver): ca. 30–60 % raskere.
**Isolate Subject: «Fyll med omgivelser» med AI, «Gjør uskarp» separat** (2026-11-11)
- Før: push-pull-pyramide (gjennomsnitt + støy) → uskarp flekk. Nå: LaMa (`Carve/LaMa-ONNX`, Apache 2.0, 208 MB fp32, 512×512) via transformers.js `AutoModel` i egen tråd (`engine/fill.worker.ts`, `engine/fill.ts`, `engine/lama.ts`): utsnitt rundt området, innsetting bare i området, fargejustering mot kanten, 2 px myk overgang. WebGPU først, ellers WASM (ca. 30 s uten GPU). Reserve uten modell: innholdsbevisst utfylling (PatchMatch, `engine/inpaint.ts`), med melding.
- «Gjør uskarp» er eget valg (`engine/blur.ts`) med styrke. Resultatet vises før det brukes (Bruk/Avbryt/Lag på nytt, «Utvid kanten»). Gjør om (redo) lagt til. Originalen endres aldri (nytt lerret; historikken har forrige).
- Tester: `engine.test.ts` (striper fortsetter, LaMa-innsetting, uskarp), `e2e/isolate-fill.spec.ts` (AI stengt ute → reserve; uskarp; Angre/Gjør om/Avbryt). Ekte AI kontrollert manuelt på brukerens bilde («Menigheten – Guds hus»), ikke i CI (nedlasting).
**Photo Design: fargekurve-gradienten redigeres uten å lages på nytt** (2026-11-11)
- Før: hver glider sendte `mode: 'curves'` → å bevege en glider laget en gradient; «Fargestyrke» var metning (ingen virkning på gråtoner); ingen av/på eller fjern (bare Angre).
- Nå (`shared/fill/CurveGradient.tsx`, `fill.ts`): opprettes bare med «Lag gradient» eller et forhåndsvalg; kontrollene sender bare feltet som endres. Nye valgfrie felt i `Fill`: `cint` (fargestyrke 0–200 %, også gråtoner) og `off` (av/på, `fillOn()`; avslått tegnes ikke i visning eller eksport, ◎ skjules). Plassering med glidere (i tillegg til ◎), tall for alle verdier, «Tilbakestill» (retning/plassering/styrke/metning), «Nullstill kurvene», «Fjern gradient». Metning beholdt som egen glider. Egne Angre-steg per handling/glider (`putFill(p, key)`).
- Tester: `curve.test.ts` (styrke, av/på), `e2e/photo-gradient.spec.ts` (PC: alt inkl. lagring/omlasting og Angre/Gjør om; mobil: Rediger-skuffen).
**Photo Design: gradient med egne farger og fordelingskurve** (2026-11-11, erstatter RGB-kurvene som kilde for nye gradienter)
- Én modell i `Fill` (modus 'curves'): `cstops` (fargestopp: farge, plass i fargerekken, dekkevne; fritt antall), `dist` (fordelingskurve: x = plass på flaten, y = plass i fargerekken), `cint` (fargestyrke), `calpha` (dekkevne/transparens; bakgrunnsfargen tegnes under), `off`, retning, x/y, form. `gradColors()` i `shared/fill/fill.ts` brukes av lerret, eksport og panel. Eldre gradienter (bare RGB-kurver) tegnes som før og gjøres om til fem fargestopp ved første endring.
- Panelet (`CurveGradient.tsx`): fargestripe (klikk = ny farge, dra/piltaster = flytt), valgt farge (fargevelger, plass, dekkevne, fjern), kurven (`CurvePad` med `channels={false}` og `decor`: fargerekken langs y og en linje per farge til der den havner), resultatstripe med merker. Tilbakestill / Tilbakestill alt (også farger) / Fjern / av-på.
- Isolate: AI-modellen lastes ikke i Safari/WebKit eller under 4 GB (Safari lastet siden på nytt pga. minne); WASM, vakt mot taus tråd.
**RAM-optimalisering** (2026-11-12, målt med `web/e2e-mem`: `npx playwright test -c e2e-mem/playwright.config.ts`, bygg i utviklingsmodus uten backend)
- Hovedårsak: ONNX Runtime (AI-segmentering i Isolate/Photo/Thumbnail, Whisper i Motion) kjørte i hovedtråden; WebAssembly-minnet krymper aldri → ca. 1,7 GB ble liggende til omlasting. Nå i egne tråder (`isolate-subject/engine/segment.worker.ts` + `segment-client.ts`, `motion-design/engine/transcribe.worker.ts`) som avsluttes ved lukking / etter 2 min uten AI-bruk / etter transkripsjon.
- Lekkasjer rettet: Photo Design frigjør bilde-blobber ved prosjektbytte/lukking og har høyst 3 nedskalerte kopier per bilde; Loop frigjør egne blob-adresser og bakgrunnsvideo ved lukking; Isolate slipper bilder/historikk i `dispose()` (React kan holde kontrolleren en stund).
- Målt (sum privat minne, alle nettleserprosesser): etter Isolate lukket 2214 MB → 302 MB; etter tre runder alle editorer ~2150 MB → 478 MB. Under AI-bruk fortsatt ~2,3 GB (modellen). Gjenstår: ~80–100 MB og ~2900 frakoblede DOM-noder per full runde (React-utviklingsbygg; ingen eier i appkoden funnet). Produksjonsbygg kan ikke måles uten innlogging.
**Fontbibliotek, 251 maler og editorutvidelser** (pågår; se `docs/maler-og-fonter.md` med sjekkliste): fase 1 (felles fontbibliotek og fontvelger, 203 fonter, `shared/fonts/`) ferdig 2026-11-12. Neste: Thumbnail-filtre F01–F13, 151 Thumbnail-maler, Photo-funksjoner, 100 Photo-maler.
**Gjenstår:**
- TB-143BF7, TB-B4A133, TB-A43E52 (Loop): verifisert mot connecthub-dev 2026-11-08 (`run-dev.mjs --only=par`, 7/7 grønne; ny test i `loop-sharing-dev.spec.ts`).
- Migreringen `item_shares` er ikke kjørt på dev: API og data virker, men Supabase avviser CLI-rollene (PAM authentication failed for cli_login_postgres / supabase_read_only_user), så DDL er blokkert. Produksjon har den allerede (20261108100000 registrert, tabellen finnes).

## Teste Loop-sakene (når dev-DB svarer)
- Krav: `connecthub-dev` (`uatpdmhnwwjgzlxaucsx`) tilgjengelig, Supabase-CLI innlogget, `web/.env.local` mot dev. Aldri prod.
- Kjør: `cd web && node e2e-dev/run-dev.mjs --only=par` (to syntetiske kontoer i «CH-test Menighet A»: Admin A og Bruker B; oppsettet kopieres og legges tilbake).
- Dekket av eksisterende spesifikasjoner: felles grunnoppsett A→B og oppdatering (`loop-sharing-dev.spec.ts`), lasting/lagring av serie fra felles grunnoppsett (`loop-base-load-dev.spec.ts`).
- Dekket av testen «personlig grunnoppsett, Del med menigheten og egne bilder» i `loop-sharing-dev.spec.ts`:
  - TB-143BF7: A lagrer felles grunnoppsett med eget bilde (`img-`) → bildet lastes opp til menighetens filer (`ch:`-referanse i `loopstudio:bases`) → B ser bildet.
  - TB-B4A133: «felles for menigheten» er standardvalget når brukeren har menighet; personlig grunnoppsett ses bare av eieren.
  - TB-A43E52 (Loop): «Del med menigheten» på et personlig grunnoppsett → kopi med ny ID i felles liste, det personlige beholdes, bilder synlige for B.
- Kode: `features/loop-studio/bases.ts`, `controller.ts` (~l. 907–931), `LoopBases.tsx`.

## Teststatus / kjente feil
- Lokalt (2026-11-08): `npm run check` grønn (556 tester); `feedback-preview.spec.ts` og `feedback-verify.spec.ts` grønne på desktop og mobil.
- Årsak til tomme rammer i innboksen: saker sendt fra den gamle widgeten (`media-lab/src/shared/feedback-widget.js`) eller før omrisset fantes har ikke `layout`; disse får nå en omtrentlig side.

## Ikke endre uten grunn / faste regler
- Ingen deploy/merge til `main` uten separat godkjenning. Ingen force-push, ikke omgå release-gate. `gh`: `C:\Program Files\GitHub CLI\gh.exe`.
- Ikke endre produksjonsdata, Supabase-innstillinger, miljøvariabler, Vercel-innstillinger/billing; ikke slett deployments eller backuper (`F:\ML-backup\…`).
- Databaser: bare additive migreringer; stopp og spør før noe eksisterende endres eller slettes.
- Aldri commit: `web/e2e-dev/mockups-cloud-logo-dev.spec.ts`, `web/e2e/feature-gaps-2.spec.ts`, `web/e2e/site-pages.spec.ts`.
- Ikke endre desktop-versjonen uten uttrykkelig ønske. Avansert modus er additiv.
- Miniatyren er alltid et forenklet omriss, aldri skjermbilde eller brukerinnhold.

## Siste commit / neste steg
- `main` og `connecthub` = de4eeba (merge av PR #36), pluss denne statuscommiten på `connecthub`.
- Neste: kjør `item_shares` på dev når Supabase godtar CLI-innlogging igjen (`npx supabase@latest db push --project-ref uatpdmhnwwjgzlxaucsx --dry-run`, så uten --dry-run). Ikke tilbakestill databasepassordet uten godkjenning.
- 2027-01-01, `mobil-forbedringer` (fra 0b1dafe): mobilrettelser. Videokoderen i Motion og Loop overvåkes (`shared/export/encoder-wait.ts`): «Avbryt» virker alltid, og svarer koderen ikke på 45 s, kommer en feilmelding. Bilder og MP4 på iPhone/iPad får et lagringsvalg (`share-file.tsx`, «Lagre i Bilder eller del …»); alle verktøy laster ned gjennom `downloadBlob`. «Lagre» står foran «Eksporter» i Photo og Motion på smal skjerm, og nye filer i Motion rulles fram. Motion på smal skjerm: `panelShut` lukker «Legg til»-panelet (bare fanene vises; åpent i tomme prosjekter), og sporets vis/lås/tøm ligger i en meny. Telefon på siden (`low`): panelene ved siden av videoen, linjen øverst i appen er skjult. Photo: `shared/ui/useKeyboardArea.ts` legger editoren over iPhone-tastaturet mens man skriver tekst.
- 2026-12-31, `claude/project-thread-wayl16` (ikke slått sammen, ikke publisert): 200 fotomaler (`F-001` …) erstatter de 165 Photo-malene i Photo og Campaign. Eksempelbilder i `web/public/maler/` (`t:<navn>`, slettes aldri når de er tatt i bruk, kilder i `docs/malbilder.md`), verktøy i `web/tools/maler/foto/`. Eget bilde: motivet klippes ut og tittelen legger seg bak (`engine/front.ts`, `engine/readable.ts`). De gamle malene ligger i `web/src/test/gamle-maler/` for testene av lagrede prosjekter.
- 2026-12-30, `feat/malidentitet` (ikke slått sammen, ikke publisert): malgrafikken i Campaign Studio tar vare på brukerens endringer (grafikk, kort, bakgrunn, etiketter, egne lag) gjennom bytte av layout, mal og rød tråd. `CAMPAIGN_SCHEMA.version` er 2 med tom migrering, så eldre faner ikke lagrer bort nye felt. Tester: `malgrafikk-endringer.test.ts`, `e2e/campaign-malgrafikk.spec.ts`.
- 2027-01-01, `claude/project-thread-plkv4l` (fra 0560ace, ikke slått sammen, ikke publisert): vei tilbake uten autentiseringsapp, se «Mistet autentiseringsapp» i CLAUDE.md. Migreringene `20270101230000_mfa_recovery` og `20270101230100_supabase_mfa_session` er ikke kjørt i noen database og krever eierens ja. Uten dem virker innloggingen som før, men nullstilling og reservekoder gir feilmelding. Ikke prøvd mot ekte Supabase, med ekte e-post eller på iPhone/Safari.
