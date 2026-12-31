# Fotomalene

1. `spec.txt`: én linje per mal (`format|oppsett|bilde-id|skrift|tittel|linje 1|linje 2`; `/` = linjeskift, `!` = tittelen
   kan dekkes mer, `<` = mindre). Overskriftene (`#`) er kategoriene.
2. `gen.mjs <bildemappe>` tegner malene med appens motor (`engine.js`: utsnitt, plass til tittelen, farger og toning) og
   skriver `docs.json` til samme mappe. Utklippene (`<bilde>.png`, bare motivet) må ligge ved siden av bildene.
3. `python3 til-app.py <bildemappe>/docs.json <bildemappe>` lager `foto.json`, katalogutdraget og bildene i `public/maler`.
4. `mini.mjs` lager miniatyrene.

Krever `npx vite --port 5195`. Alt kjøres i `web/`. Kildene til bildene står i `docs/malbilder.md`.
