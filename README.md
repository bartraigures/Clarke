# Clarke

A space trading game in the browser, with real physics: the real solar system at its real size, Kepler orbits, real distances and travel times, and real relativity between the stars. The one invented thing is the drive fuel, caloric, which makes long torch burns possible.

- **Play:** https://bartraigures.github.io/Clarke/
- **Player's guide:** https://bartraigures.github.io/Clarke/manual/ ([quick start](https://bartraigures.github.io/Clarke/manual/quickstart.html), [full manual](https://bartraigures.github.io/Clarke/manual/manual.html))

In the game, press `?` for the controls; the controls panel links to the manual.

## Running it locally

```
npm install
npx vite
```

Tests: `npx vitest run --dir src`. Type-check: `npx tsc --noEmit`. Build: `npm run build`.

Built with TypeScript, Three.js (WebGPU, with a WebGL2 fallback) and Vite. The manual is plain HTML in `public/manual/`, published with the game.

## Credits

Planet maps: Solar System Scope (CC BY 4.0) and NASA/USGS (public domain); see `public/textures/CREDITS.md`. Star data: the HYG database (CC BY-SA 4.0) and the NASA Exoplanet Archive; see `public/data/CREDITS.md`.
