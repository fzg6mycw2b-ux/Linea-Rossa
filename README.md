# Linea Rossa

A Three.js (r170) browser racing game, built for iPhone. No build step.

## Run locally
Browsers block ES modules from file://, so serve the folder:

    python3 -m http.server 8000

then open http://localhost:8000 (on a phone: use your computer's LAN IP).

## Host on GitHub Pages
Push this folder to a repo, then Settings > Pages > deploy from the main branch (root).

## Add to the iPhone home screen
Open the Pages address in Safari, tap Share > Add to Home Screen. It opens full screen with the Linea Rossa icon
(manifest.json + the apple-* tags in index.html; icons in icons/).

## Layout
- index.html - page + UI
- css/ - styles
- js/ - game code (world.js = environment, trackCore.js = tracks/physics, main.js = game loop)
- lib/ - bundled Three.js
- assets/ - car models and other assets
