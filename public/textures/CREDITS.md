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

## Earth, Moon and lunar terrain (NASA)

- `earth_16k.jpg` — NASA Blue Marble Next Generation with topography and
  bathymetry, December (NASA Earth Observatory), resized from 21600 px.
- `moon_16k.jpg`, `moon_height.bin`, `moon_normal.jpg` — NASA Scientific
  Visualization Studio "CGI Moon Kit" (Lunar Reconnaissance Orbiter colour map
  and laser-altimeter elevation model). The normal map and the reduced height
  grid were derived from the elevation model.

These are US Government works in the public domain.

## Hull textures

`hull-cream.jpg` and `hull-mech.jpg` were generated for this project with OpenAI's image model (prompts in `art/concepts/tex-hull-*.txt`).
