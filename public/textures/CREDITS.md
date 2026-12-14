# Texture credits

Planet, Moon, Sun and ring textures in this folder are from
[Solar System Scope](https://www.solarsystemscope.com/textures/), based on
NASA imagery, and are distributed under the
[Creative Commons Attribution 4.0 International licence](https://creativecommons.org/licenses/by/4.0/).

Files were renamed on download (for example `8k_earth_daymap.jpg` → `earth.jpg`);
the images themselves are unmodified.

## Moons of Jupiter and Saturn (USGS Astrogeology)

`io.jpg`, `europa.jpg`, `ganymede.jpg`, `callisto.jpg` and `titan.jpg` are from
global mosaics published by the USGS Astrogeology Science Center (data from
NASA's Voyager, Galileo and Cassini missions), downloaded from
<https://planetarymaps.usgs.gov/mosaic/>. These are US Government works in the
public domain. They were converted to 8-bit JPEG (contrast-stretched where
greyscale), downsampled to at most 8192 px wide, had coverage gaps filled with
mean grey, and were rolled horizontally where needed so longitude 0 is at the
image centre (east to the right).

- `io.jpg` — Io Galileo SSI / Voyager Global Mosaic, colour merge, 1 km
  (`Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km.tif`)
- `europa.jpg` — Europa Voyager / Galileo SSI Global Mosaic, 500 m, greyscale
  (`Europa_Voyager_GalileoSSI_global_mosaic_500m.tif`)
- `ganymede.jpg` — Ganymede Voyager / Galileo SSI Global Mosaic, 1 km, greyscale
  (`Ganymede_Voyager_GalileoSSI_global_mosaic_1km.tif`)
- `callisto.jpg` — Callisto Voyager / Galileo SSI Global Mosaic, 1 km, greyscale
  (`Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif`)
- `titan.jpg` — Titan Cassini ISS Global Mosaic (938 nm), 4 km, greyscale
  (`Titan_ISS_P19658_Mosaic_Global_4km.tif`)

## Pluto and Charon (NASA New Horizons, 2015 flyby)

- `pluto_16k.jpg`, `pluto.jpg`, `lo/pluto.jpg`: the colour of NASA's "Pluto
  Global Color Map" (Ralph/MVIC, NASA/JHUAPL/SwRI,
  <https://science.nasa.gov/resource/pluto-global-color-map>), with the fine
  detail of the USGS Astrogeology "Pluto New Horizons LORRI MVIC Global
  Mosaic 300m" (`Pluto_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif`,
  <https://planetarymaps.usgs.gov/mosaic/>) laid over its brightness.
- `charon.jpg`, `lo/charon.jpg`: USGS Astrogeology "Charon New Horizons LORRI
  MVIC Global Mosaic 300m" (`Charon_NewHorizons_Global_Mosaic_300m_Jul2017_8bit.tif`),
  greyscale (tinted in the game).

Both were rolled so longitude 0 is at the image centre and resized. **The
south of both (below about 30 deg S) was in darkness at the flyby and is not
real:** it is filled with the body's own map turned about, blurred, and
blended half-way to the colour of its northern plains, feathered into the
real data. US Government works / NASA imagery, public domain; credit
NASA/JHUAPL/SwRI and the USGS.

## Earth, Moon and lunar terrain (NASA)

- `earth_16k.jpg` — NASA Blue Marble Next Generation with topography and
  bathymetry, December (NASA Earth Observatory), resized from 21600 px.
- `moon_16k.jpg`, `moon_height.bin`, `moon_normal.jpg` — NASA Scientific
  Visualization Studio "CGI Moon Kit" (Lunar Reconnaissance Orbiter colour map
  and laser-altimeter elevation model). The normal map and the reduced height
  grid were derived from the elevation model.

These are US Government works in the public domain.

## Close-up Mars and Moon tiles (USGS Astrogeology)

The tiles in `tiles/mars/` and the finest level of `tiles/moon/` (`L3`) were
made by `tools/tiles/build-big.mjs` from two global mosaics downloaded from
<https://planetarymaps.usgs.gov/mosaic/>. US Government works in the public
domain.

- Mars Viking MDIM2.1 colour mosaic, USGS Astrogeology / NASA, public domain
  (`Mars_Viking_MDIM21_ClrMosaic_global_232m.tif`). Its fine detail (below
  about 20 km) is laid over the broad colours of `mars.jpg` (Solar System
  Scope, CC BY 4.0, above).
- LRO LROC WAC global mosaic 100 m, NASA/GSFC/Arizona State University, USGS
  Astrogeology, public domain (`Lunar_LRO_LROC-WAC_Mosaic_global_100m_June2013.tif`).
  Only its finest detail (below about 1.3 km) is laid over `moon_16k.jpg`.

## Martian terrain (NASA Mars Global Surveyor)

- `mars_height.bin`, `mars_height.json`, `mars_normal.jpg` — derived from the
  Mars Orbiter Laser Altimeter (MOLA) Mission Experiment Gridded Data Record
  global topography at 16 pixels per degree (`MEGT90N000EB`, data set
  MGS-M-MOLA-5-MEGDR-L3-V1.0; NASA Planetary Data System Geosciences Node;
  NASA/GSFC MOLA Science Team). Reduced to 2880 x 1440 for the height grid and
  turned into a normal map by `tools/mola/build.mjs`. US Government work, public
  domain.
- `titan_height.bin`, `titan_height.json`, `titan_normal.jpg` — derived from
  P. Corlies et al. (2017), "Titan's topography and shape at the end of the
  Cassini mission", Geophysical Research Letters 44; dataset: P. Corlies (2017),
  SAR-Topo Derived Digital Topographic Models of Saturn's Moon Titan, Cornell
  University eCommons, DOI 10.7298/m4dv-gv95 (`topo_4PPD_interp.cub`,
  `topo_4PPD.cub`). CC0 1.0 (public domain dedication). Cassini measured about
  14% of the surface; the rest is the authors' interpolation. Resampled to
  2880 x 1440, seas held flat at their measured levels, by `tools/titan/build.mjs`.

## Hull textures

`hull-cream.jpg` and `hull-mech.jpg` were generated for this project with OpenAI's image model (prompts in `art/concepts/tex-hull-*.txt`).
