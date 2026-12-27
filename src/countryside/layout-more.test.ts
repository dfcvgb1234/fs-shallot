import { PRESETS } from "../terrain/generate";
import { casesOf, checkLayouts } from "./layout-checks";

// The other half of layout.test.ts, and one large map.
checkLayouts([...casesOf(Object.keys(PRESETS).filter((_, i) => i % 2 === 1)), ["Farmland", 8192, 5]]);
