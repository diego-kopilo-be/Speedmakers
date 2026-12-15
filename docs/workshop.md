# Speedmakers Workshop

## Omgevingen

De Astro-pagina’s blijven statisch. De endpoints in `api/` draaien op Vercel. Gebruik een aparte database en afzenderinstellingen in previews. De productieomgeving gebruikt de bestaande Speedmakers-infrastructuur.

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
