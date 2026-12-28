# Performance

## Measuring

- `bench` in the console goes through fixed views and prints frames per second, the mean frame and the slowest 1%, with blur, grass and shadows switched off in turn. Compare runs at the same window size and on the same map.
- `?profile` in the address adds the engine's profiler (F3), and time on the graphics card to what `bench` prints.
- `?stress=500` starts on an 8 km map with that many machines and their fields, at work.
- `bun test ./tests/scale.node.ts` prints the processor time of every system. `SCALE_MACHINES` sets how many machines there are.

## What a frame costs

- **What the camera sees**: grass, crops, trees, bales, animals and the parts of machines are only laid out near the camera, and what is built is only looked at again when its version changes.
- **What is at work**: machines drive in every step but are posed once a frame, and those that rest in their bay only now and then. Haulers look for new loads every half second of game time. A round of all rotations is spread over frames on farms with more than 40 fields.
- **What a pixel shows**: the ground's shader works out fields, yards and roads only where they are, and the crop's only the plant that stands there. A new surface or crop belongs in a branch of its own, with `fwidth` outside it.

All levels of a mesh whose shader hangs on exact positions, such as the grass, need the same bounds: the engine stores positions as fractions of them.

## Maps larger than 8 km

What stands in the way, none of it changed yet:

- **Heights**: `RESOLUTION` is 1,025 samples a side whatever the size, so they are 8 m apart at 8 km and would be 16 m at 16 km, too coarse for rivers and slopes. It takes more samples, best in tiles loaded near the camera.
- **Pages**: `TABLE` in `src/terrain/ground.ts` has 128 pages of 64 m a side, which is 8,192 m exactly. A table of 256 does for 16 km.
- **Page atlas**: 128 pages across and at most 8,192 texels high, so 16,384 pages, or 67 km² of ground with fields, crops, roads or yards on it. A fully built 16 km map would need up to four times that: more layers, or only the pages near the camera on the graphics card.
- **Fields**: a cell holds the number of its field in 13 bits, so 8,191 of them.
- **Precision**: places are 32-bit floats, a millimeter apart at 8 km from the middle, which is enough for 16 km.
