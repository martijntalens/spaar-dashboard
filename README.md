# Spaar-dashboard 🐷

Een dashboard voor twee personen om samen een beleggingsrekening en spaarpotjes bij te houden en de maandelijkse inleg te verdelen. Werkt op desktop en mobiel, en kan als app op het beginscherm.

Het is een statische webpagina (HTML, CSS, JavaScript) zonder build-stap. Synchronisatie tussen apparaten loopt via [Supabase](https://supabase.com) (PostgreSQL, EU-regio).

> **Privacy:** deze repository bevat geen saldi of persoonlijke gegevens. Die staan alleen in de Supabase-database, die is afgeschermd met inloggen en Row Level Security. De bestanden met de beginstand (`supabase/beginstand.sql`, `data/`) staan in `.gitignore`.

Een uitgebreide uitleg voor gebruikers staat in de app zelf: knop **❓ Hoe werkt het?** ([`uitleg.html`](uitleg.html)).

## Wat zit erin

| Onderdeel | Wat het doet |
|---|---|
| **Te verdelen** | Op een vaste dag (standaard de 25e) komt het maandbedrag automatisch klaar te staan om te verdelen. |
| **Verdelen** | Per rekening een bedrag kiezen met ± knoppen en snelknoppen. **✨ Voorstel volgens afspraken**: de potjes op prioriteit, en de rest naar de belegging. |
| **Beleggingsrekening** | Stand ten opzichte van het doel, de fictieve stand na geplande overboekingen, een prognose op basis van de vaste inleg (terugkerende overboeking, los van het maandbedrag) en de inleg deze periode. |
| **Rendement & projectie** | Berekend rendement (na kosten) op de beleggingskaart, vanaf de start van de rekening via een eenmalige import van het bankoverzicht en daarna bij elke koersupdate. Knop **🔮 Projectie** opent een aparte pagina (`projectie.html`) met een rekenvoorbeeld: aantal jaren, inleg per maand, extra inleg, laag/middel/hoog rendement en optioneel inflatie. |
| **Hypotheek** | Knop **🏠 Hypotheek** opent een aparte pagina (`hypotheek.html`) met het verloop van de lening (restschuld, rente en aflossing per jaar), per jaar het fiscaal voordeel en de maandlast bruto en netto, en een rekentool voor de voorlopige aanslag. De gegevens van de lening vul je op de pagina in; ze staan alleen in de database, niet in de code. |
| **Spaarpotjes** | Kleurmarkering ten opzichte van het doel (groen, oranje, rood; instelbaar). Per potje: erbij, eraf, overboeken of de stand corrigeren. |
| **Plannen, actiepunten, afspraken** | Geplande overboekingen, eenmalig of terugkerend (uitvoeren met één klik), to-do's en gemaakte afspraken. |
| **Inzicht** | Verloop van het totaal gespaard & belegd (belegging, potjes, vrij geld) per periode, met de groei gesplitst in inleg en koers, plus de verdeling over alle rekeningen. |
| **Geschiedenis** | Elke boeking met wie hem deed. Elke boeking is terug te draaien. |
| **Synchronisatie** | Wijzigingen zijn binnen een seconde zichtbaar op het andere apparaat. Offline gemaakte wijzigingen worden verstuurd zodra er weer verbinding is. |

## Hoe de synchronisatie werkt

Elke wijziging is een regel in een gedeeld **logboek** (tabel `events`), en elk apparaat berekent de stand uit dat logboek.

- **Niets overschrijven:** omdat alles regels in een logboek zijn, overschrijven jullie elkaars wijzigingen niet als jullie tegelijk iets doen.
- **Maandinleg maar één keer:** de maandinleg heeft per maand een vaste id. Ook als jullie allebei op de 25e het dashboard openen, wordt hij maar één keer geboekt.
- **Logboek kan alleen groeien:** regels kunnen niet worden gewijzigd of verwijderd. "Ongedaan maken" voegt een nieuwe regel toe.

## Eenmalig instellen

### 1. Supabase-project
1. Maak een account aan op <https://supabase.com> en kies **New project**, met regio **Central EU (Frankfurt)**.
2. Ga naar **SQL Editor** → *New query*, plak de inhoud van [`supabase/schema.sql`](supabase/schema.sql) en klik **Run**.
3. Open `supabase/beginstand.sql` (alleen lokaal, niet in git). Vul jullie twee e-mailadressen in en voer het script op dezelfde manier uit.

### 2. Inloggen instellen
1. **Authentication → Sign In / Providers**: zet *Allow new users to sign up* **uit**.
2. **Authentication → Users → Invite user**: nodig beide e-mailadressen uit.
3. **Authentication → Emails → Magic Link**: zet `{{ .Token }}` in de mailtekst, zodat de mail een code van 6 cijfers bevat. Dat werkt ook in de app op je beginscherm, waar een inloglink in een andere browser zou openen. Bijvoorbeeld:
   ```html
   <h2>Inloggen op het spaar-dashboard</h2>
   <p>Je code: <strong>{{ .Token }}</strong></p>
   ```
4. **Authentication → URL Configuration**: zet bij *Site URL* het adres van het dashboard, bijvoorbeeld `https://<gebruiker>.github.io/spaar-dashboard/`.

### 3. Koppelen
Vul in [`js/config.js`](js/config.js) de *Project URL* en de *publishable key* in (bij oudere projecten heet die *anon public key*). Je vindt ze onder Project Settings → API keys. Die sleutel mag openbaar zijn: de Row Level Security-regels bepalen wie wat mag.

**Zet nooit de `service_role`- of secret key in deze repository.**

### 4. Online zetten
Zet GitHub Pages aan: Settings → Pages → *Deploy from a branch* → `main`, map `/`. Open de pagina op je telefoon en kies *Zet op beginscherm*.

## Lokaal draaien

Dit commando start een kleine webserver op <http://localhost:8765>:

```powershell
powershell -ExecutionPolicy Bypass -File tools\serve.ps1
```

Zonder ingevulde `js/config.js` draait het dashboard zonder synchronisatie (alleen dit apparaat). Staat er een `data/beginstand.json`, dan wordt die als beginstand gebruikt.

Met `?datum=2026-12-25` simuleer je een datum. Dat kan alleen zonder synchronisatie, zodat er geen testboekingen in de gedeelde database komen.
