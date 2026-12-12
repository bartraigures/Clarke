#!/bin/bash
# Build Pluto and Charon surface maps from the New Horizons mosaics.
set -euo pipefail
S=/private/tmp/claude-501/s/401593977521/scratchpad/pluto-src
W=/private/tmp/claude-501/s/401593977521/scratchpad/pluto-work
O=$W/out
mkdir -p $W $O
export MAGICK_TEMPORARY_PATH=$W
M="magick -limit memory 8GiB -limit map 16GiB"

# ---- Pluto, worked at 16384x8192; lon 0 moved to the centre (USGS maps start at lon 0).
$M $S/pluto_mosaic_8bit.tif -resize '16384x8192!' -roll +8192+0 -depth 16 $W/mos.png
$M $S/pluto_color.jpg -resize '16384x8192!' -roll +8192+0 -depth 16 $W/col.png
# Where each has data (black = nothing), eroded a little so edges do not bleed.
$M $W/mos.png -threshold 1% -morphology Erode Disk:4 $W/mos_mask.png
$M $W/col.png -colorspace gray -threshold 1% -morphology Erode Disk:4 $W/col_mask.png
# Fine detail of the 300 m mosaic, centred on 0.5, nothing where it has no data.
$M $W/mos.png -blur 0x6 $W/mosblur.png
$M $W/mos.png $W/mosblur.png -compose Mathematics -define compose:args='0,-1,1,0.5' -composite $W/detail0.png
$M -size 16384x8192 xc:gray50 $W/detail0.png $W/mos_mask.png -composite $W/detail.png
# Colour map's L channel plus the detail; a, b from the colour map.
$M $W/col.png -colorspace Lab -separate $W/lab_%d.png
$M $W/lab_0.png $W/detail.png -compose Mathematics -define compose:args='0,1.1,1,-0.55' -composite $W/L2.png
$M $W/L2.png $W/lab_1.png $W/lab_2.png -set colorspace Lab -combine -colorspace sRGB $W/pluto_col.png
# The south in darkness at the flyby: the planet's own surface turned about and blurred to far-side sharpness.
$M $W/pluto_col.png -flip -flop -blur 0x14 $W/fill.png
$M $W/col_mask.png -blur 0x24 $W/feather.png
$M $W/fill.png $W/pluto_col.png $W/feather.png -composite -depth 8 $W/pluto_full.png
$M $W/pluto_full.png -quality 90 $O/pluto_16k.jpg
$M $W/pluto_full.png -resize 8192x4096 -quality 90 $O/pluto.jpg
$M $W/pluto_full.png -resize 2048x1024 -quality 88 $O/pluto_lo.jpg

# ---- Charon, 8192x4096, greyscale (tinted in the game).
$M $S/charon_mosaic_8bit.tif -resize '8192x4096!' -roll +4096+0 -depth 16 $W/cmos.png
$M $W/cmos.png -threshold 1% -morphology Erode Disk:3 $W/cmask.png
$M $W/cmos.png -flip -flop -blur 0x10 $W/cfill.png
$M $W/cmask.png -blur 0x16 $W/cfeather.png
$M $W/cfill.png $W/cmos.png $W/cfeather.png -composite -depth 8 $W/charon_full.png
$M $W/charon_full.png -colorspace gray -quality 90 $O/charon.jpg
$M $W/charon_full.png -colorspace gray -resize 2048x1024 -quality 88 $O/charon_lo.jpg
ls -l $O
