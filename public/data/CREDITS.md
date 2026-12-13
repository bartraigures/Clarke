# Data credits

`stars.json` is derived from:

- The **HYG star database** v4.1 by David Nash (astronexus), which combines
  the Hipparcos, Yale Bright Star and Gliese catalogues. Licensed
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
  <https://github.com/astronexus/HYG-Database>
  It was filtered (naked-eye stars, stars within 25 parsecs, and exoplanet
  hosts), and positions were rotated into ecliptic coordinates. As a derived
  work, `stars.json` is shared under the same CC BY-SA 4.0 licence.
- The **NASA Exoplanet Archive** (Planetary Systems Composite Parameters),
  operated by Caltech under contract with NASA: confirmed planets within
  50 parsecs. <https://exoplanetarchive.ipac.caltech.edu>

Planets shown for stars with none on record are invented by the game and are
labelled as such.

`rings_saturn.json` (the radial profile of Saturn's rings) is derived by
`tools/rings/build.mjs` from ring occultation profiles in the **NASA Planetary
Data System, Ring-Moon Systems Node** (<https://pds-rings.seti.org>), public
domain:

- `VG_2801`: Voyager 2 photopolarimeter (PPS) occultation of delta Scorpii,
  1981, profile `PS1P01` at 10 km.
- `COUVIS_8001`: Cassini Ultraviolet Imaging Spectrograph (UVIS) occultation of
  126 Tauri, 2005 day 139, egress, 10 km.
- `CORSS_8001`: Cassini Radio Science (RSS) occultation, Rev 7, 2005 day 123,
  X band, egress, 10 km.

The particle albedos and colours per ring region in the same file are the
game's choice, guided by published ring photometry; they are not measurements
from these datasets.

`titan_units.bin` and `titan_units.json` (Titan's geomorphological units and
its seas and lakes, 16 pixels per degree) are derived by `tools/titan/build.mjs`
from the global geomorphologic map of **Lopes et al. (2020)**, "A global
geomorphologic map of Saturn's moon Titan", Nature Astronomy 4, 228-233;
dataset on Mendeley Data, DOI 10.17632/f6jrtyfp66.2. Licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Which of the mapped
lake basins hold liquid, and at what level, was decided by the game from the
latitude and the measured topography of Corlies et al. (2017), DOI
10.7298/m4dv-gv95 (CC0); see the script.
