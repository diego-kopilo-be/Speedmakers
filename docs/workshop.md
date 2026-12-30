# Speedmakers Workshop

## Omgevingen

De Astro-pagina’s blijven statisch. De endpoints in `api/` draaien op Vercel. Voor de eerste beschermde preview wordt het bestaande, lege Supabase-project Speedmakers gebruikt. Maak alleen herkenbare testreservaties en verwerk testmail uitsluitend via `WORKSHOP_PREVIEW_EMAIL`. Ruim de testgegevens op en verwijder de previewtoegang tot deze database voordat echte reservaties worden aangenomen. Gebruik voor previews na livegang een afzonderlijke database of de geïsoleerde GitHub-tests.

| Variabele | Gebruik |
| --- | --- |
| `SUPABASE_URL` | URL van het Supabase-project |
| `SUPABASE_SERVICE_ROLE_KEY` | Alleen server-side. Geef nooit door aan Astro-clientcode. |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase Auth voor beheer |
| `WORKSHOP_RATE_SECRET` | Willekeurig servergeheim voor het pseudonimiseren van rate-limit sleutels |

## Migraties

De map `supabase/migrations/` bevat de historische migraties en de latere wijzigingen. De eerste drie versies zijn al toegepast op Speedmakers. Vergelijk de migratiehistoriek vóór je naar een andere omgeving pusht. Test nieuwe migraties eerst op een aparte database. De zeven oorspronkelijke tabellen blijven uitsluitend server-side benaderbaar.

## Beheerders

Schakel publieke registratie uit onder Supabase Auth. Maak de beheerder aan via de daarvoor bedoelde Auth-functie in het dashboard en voeg daarna de gebruikers-ID van het geverifieerde account toe aan `public.admin_users`. Controleer dat een Auth-account zonder die rij geen toegang heeft. De aanmeldpagina staat op `/werkplaats/`. Een browsersessie verloopt na maximaal één uur.

## Verificatie

Voer `npm ci`, `node --test` en `npm run build` uit. Test `/api/workshop-booking` en `/api/workshop-admin` ook op de Vercel-preview, omdat Astro dev alleen de statische frontend serveert.

## Planning

Vul per week de werkelijke onderhoudsmomenten in via de weekplanning. Het sjabloon biedt 22 of 26 stuks en vraagt de flexibele weekavond en de drie starturen. De klant kan ook bij een capaciteitswaarschuwing reserveren. Aflever- en afhaalblokkeringen staan los van de onderhoudsuren.

## E-mail en persoonsgegevens

Bij een nieuwe webreservatie ontvangen geverifieerde werkplaatsbeheerders een afzonderlijke melding, ook wanneer de klant alleen een gsm-nummer invult. De melding verwijst naar de afgeschermde werkplaats. Reservaties die in de werkplaats worden aangemaakt, sturen geen beheerdersmelding bij het aanmaken. Wanneer een klant een afhaalmoment kiest of wijzigt, ontvangen geverifieerde werkplaatsbeheerders een aparte e-mail met het gekozen tijdstip.

Configureer `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `APP_BASE_URL`, `WORKSHOP_STATUS_SECRET` en `CRON_SECRET` als servervariabelen. Gebruik een geverifieerd Resend-domein. Stel voor een preview expliciet `WORKSHOP_PREVIEW_EMAIL` in met een gecontroleerd testadres. De preview verzendt uitsluitend naar dat adres. De persoonlijke statuslink verloopt 90 dagen na het verstrijken van de gewenste datum of 90 dagen na de laatste statusvernieuwing als die later valt.

Vercel Cron is ingesteld als dagelijkse reserve. Stel regulier herproberen om de tien minuten in met Supabase Cron. Activeer daarvoor `pg_cron` en `pg_net`, maak de Vault-items `workshop_cron_url` en `workshop_cron_secret` aan en voer `supabase/operations/schedule-notifications.sql` uit. De URL is de publieke, met HTTPS bereikbare URL naar `/api/workshop-notifications`. Het geheim moet overeenkomen met `CRON_SECRET` in Vercel. De niet-commerciële Speedmakers-werkplaats blijft op Vercel Hobby. De dagelijkse Vercel-taak past binnen dit plan. Supabase verzorgt de herpogingen tussen de dagelijkse uitvoeringen. Na een geslaagde reservering, afronding of afhaalkeuze volgt ook een directe verzendpoging. Controleer mislukte of onzekere leveringen via de verzendhistoriek en Resend. Na 22 uur zonder bevestiging vraagt een verzending manuele controle vanwege de idempotentieperiode van Resend.

Beheerders kunnen een persoonlijke link intrekken of een afgesloten reservatie anonimiseren en tegelijk de persoonsgegevens uit de outbox verwijderen. Leg de toepasselijke bewaartermijn vast vóór productie en plan de periodieke opschoning volgens die termijn.

## KPI
Open **KPI** from the authenticated workshop overview and activate it once using the actual numbers of pairs of skis and snowboards already picked up (including partial pickups) at that moment. The cutoff is permanent; later corrections to opening balances do not reset accumulated pickups. Standard rates default to €20 and €25 and may be edited; the current rates apply to all counts, so the amount is an estimate, not actual received payments. Register extra labor, repairs, wax, or specialty type surcharges manually. Only enter the extra amount over the base rate. Incorrect extra entries can be voided and replaced. Do not enter customer information in descriptions. Each new collected item creates exactly one database record in the same transaction. The public website and existing operational Excel pickup export are unaffected. No Microsoft credentials, scheduled calls or additional services are required.
