# Linea Rossa

A Three.js (r170) browser racing game, built for iPhone. No build step.

## Run locally
Browsers block ES modules from file://, so serve the folder:

    python3 -m http.server 8000

then open http://localhost:8000 (on a phone: use your computer's LAN IP).

## Host on GitHub Pages
Push this folder to a repo, then Settings > Pages > deploy from the main branch (root).

## Layout
- index.html - page + UI
- css/ - styles
- js/ - game code (world.js = environment, trackCore.js = tracks/physics, main.js = game loop)
- lib/ - bundled Three.js
- assets/ - car models and other assets
