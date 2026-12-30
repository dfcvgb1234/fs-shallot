import type { Tool } from "./build";

/** Line drawings on a 24 × 24 grid, as SVG path data. They take the color of the text around them. */
const PATHS = {
    // The dock and the menu
    build: "M14 6l4-3 4 4-3 4zM15.5 8.5L4 20M4 20l-1-1M6.5 13.5l4 4",
    fields: "M2 9c5-3 15-3 20 0M2 20L8 7.4M22 20L16 7.4M9 20l2-13M15 20L13 7M2 20h20",
    machines: "M3 13h5l1-7h6l1 6h4v4M9 6h6M5.5 13.5a4 4 0 1 0 5 5M7 17.5h.01M7 21.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM18.5 21.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM11 18.5h5",
    land: "M5 21V4M5 5h13l-3 4 3 4H5M2 21h8M14 21h2M20 21h2",
    overlays: "M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
    shop: "M4 10v10h16V10M3 10l2-6h14l2 6zM3 10c0 3 4.5 3 4.5 0 0 3 4.5 3 4.5 0 0 3 4.5 3 4.5 0 0 3 4.5 3 4.5 0M10 20v-5h4v5",
    contracts: "M5 3h10l4 4v14H5zM15 3v4h4M8 10h8M8 13h5M8 18c1-3 2-3 2.5 0s1.5 1 2-.5 1.5-1 3 .5",
    bank: "M2 9l10-6 10 6zM2 21h20M4 18h16M6 9v9M10 9v9M14 9v9M18 9v9",
    weather: "M8 3v1.5M3.5 7.5H5M4.8 4.3l1 1M11.2 4.3l-1 1M6 11a3 3 0 1 1 5-3M8 20h9.5a3.5 3.5 0 0 0 .5-7 5.5 5.5 0 0 0-10.5-.5A4 4 0 0 0 8 20z",
    plan: "M6 3h12v18H6zM9 7h6M9 11h6M9 15h3M15 17l1.5 1.5",
    menu: "M4 7h16M4 12h16M4 17h16",
    graphics: "M2 12c5-8 15-8 20 0-5 8-15 8-20 0zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    audio: "M3 9.5v5h4l5 4.5V5L7 9.5zM15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11",
    gameplay: "M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M15 5v4M9 10v4M17 15v4",
    controls: "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M18 10h.01M8 14h8",
    map: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14",
    saves: "M4 3h13l3 3v15H4zM8 3v6h8V3M7 21v-8h10v8M10 16h4",
    resume: "M7 4l12 8-12 8z",
    dice: "M4 4h16v16H4zM8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01",
    // Kinds of building work
    ground: "M12 5l10 6-10 6L2 11zM2 15l10 6 10-6",
    road: "M8 3L3 21M16 3l5 18M12 4v3M12 10v4M12 17v4",
    parking: "M4 3h16v18H4zM10 17V7h3.5a3 3 0 0 1 0 6H10",
    buildings: "M3 21V10l9-6 9 6v11zM8 21v-7h8v7M8 14l8 7M16 14l-8 7",
    market: "M12 4v16M8 20h8M4 7h16M4 7l-2.5 6h5zM20 7l-2.5 6h5zM1.5 13a2.5 2 0 0 0 5 0M17.5 13a2.5 2 0 0 0 5 0",
    fence: "M4 21V7l2-3 2 3v14zM16 21V7l2-3 2 3v14zM8 10h8M8 16h8",
    plants: "M12 21v-9M12 12c0-5 3-8 9-8 0 6-4 8-9 8zM12 15c0-4-3-6-8-6 0 5 3 6 8 6z",
    terrain: "M2 20L9 7l4 7 3-4 6 10zM7 11l2 1.5 2-1.5",
    // Buildings
    barn: "M3 21V11l9-6 9 6v10M3 21h18M7 21v-8h10v8M12 13v8",
    house: "M3 12l9-8 9 8M5 10v11h14V10M10 21v-6h4v6M16 7V4h2v5",
    cabin: "M2 12l10-6 10 6M4 11v10h16V11M7 21v-6h3v6M14 21v-6h3v6",
    greenhouse: "M4 21V11a8 7 0 0 1 16 0v10zM12 4v17M4 13h16M8 5.5V21M16 5.5V21",
    silo: "M7 21V8a5 4 0 0 1 10 0v13zM7 11h10M7 16h10M4 21h16",
    "flat-storage": "M2 10l10-6 10 6M3 9.5V21h18V9.5M12 21v-5M5 21c1-4 4-4 5 0M14 21c1-6 4-6 5 0",
    hopper: "M7 4h10v8l-3 4v2h-4v-2l-3-4zM7 8h10M5 12v9M19 12v9M3 21h18",
    shelter: "M2 9l10-5 10 5M4 9v12M20 9v12M8 21v-5h8v5zM10 16v-4h4v4",
    pump: "M4 20.5h12M6.5 20.5V8h5v12.5M9 8V4M5.5 4H14M11.5 11h4a2 2 0 0 1 2 2v1.5M17.5 17.5v2.5",
    sprinkler: "M12 20.5V10M8 20.5h8M12 10l-3-2M12 10l3-2M6 9a7 7 0 0 0-3 4M18 9a7 7 0 0 1 3 4M8 5a5 5 0 0 0-4 1M16 5a5 5 0 0 1 4 1",
    tank: "M3 8a9 3 0 0 0 18 0 9 3 0 0 0-18 0zM3 8v9a9 3 0 0 0 18 0V8",
    mill: "M9 21l1-9M15 21l-1-9M6 21h12M12 8L6 2.5M12 8l5.5-6M12 8l-5.5 6M12 8l6 5.5M4.5 4l3-3M16 1l3 3M8 15.5l-3-3M16.5 15l3-3",
    seeds: "M5 21V8l7-4 7 4v13zM3 21h18M12 18v-6M12 14c-3 0-4-1-4-3 3 0 4 1 4 3zM12 13c3 0 4-1 4-3-3 0-4 1-4 3z",
    cheese: "M2 14L14 6a8 8 0 0 1 8 8zM2 14v6h20v-6M7 17h.01M13 17.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0zM13 11h.01",
    cloth: "M6 3h12M6 21h12M8 3v18M16 3v18M8 7l8 2M8 11l8 2M8 15l8 2",
    meat: "M8 16a6 5 0 0 1-2-9c4-4 12-3 14 2 1 4-3 8-7 7-2 0-3 1-5 0zM8 16l-3 3M5 19a1.5 1.5 0 1 0-2 1.5A1.5 1.5 0 1 0 5 19zM14 10h.01",
    covered: "M2 8l10-4 10 4M4 8v13M20 8v13M10 19v-8h2.5a2.25 2.25 0 0 1 0 4.5H10",
    // Fences and plants
    hedge: "M3 20v-8c0-3 3-4 4.5-2C8 7 12 7 12.5 10c1-3 5-3 5 0 2-1 3.5 0 3.5 2v8zM8 14h.01M13 16h.01M17 13h.01",
    wire: "M5 21V4M19 21V4M5 8h14M5 13h14M5 18h14",
    gate: "M3 21V6M21 21V6M3 9h18M3 18h18M3 18L21 9",
    tree: "M12 21v-7M12 14c-6 1-8-4-5-6-1-4 4-6 5.5-4C15 2 19 5 17 8c3 3 0 7-5 6zM12 17l3-2",
    birch: "M12 21V9M12 15c-4 1-6-2-5-5 0-4 3-7 5-7s5 3 5 7c1 3-1 6-5 5zM12 12l2-2M12 18h2",
    spruce: "M12 2l4 6h-2l4 5h-2.5l4 5h-15l4-5H6l4-5H8zM12 18v4",
    bush: "M4 19c-3-3-1-7 2-7 0-4 6-6 8-3 4-1 6 2 5 4 3 1 3 5 1 6z",
    flower: "M12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM12 9c-3-6 3-6 0 0M12 13c-3 6 3 6 0 0M10 11c-6-3-6 3 0 0M14 11c6-3 6 3 0 0M12 17v5",
    clear: "M4 4l16 16M20 4L4 20",
    // Weather
    sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.5v2.5M12 19v2.5M2.5 12h2.5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8",
    cloud: "M7 18.5h10.5a4 4 0 0 0 .5-8 6 6 0 0 0-11.5-.5A4.3 4.3 0 0 0 7 18.5z",
    rain: "M7 14h10.5a4 4 0 0 0 .5-8 6 6 0 0 0-11.5-.5A4.3 4.3 0 0 0 7 14zM8 17l-1 3.5M12.5 17l-1 3.5M17 17l-1 3.5",
    storm: "M7 13h10.5a4 4 0 0 0 .5-8 6 6 0 0 0-11.5-.5A4.3 4.3 0 0 0 7 13zM13 13l-3 4.5h4L11 22M6.5 16l-1 3M18 16l-1 3",
    snow: "M7 14h10.5a4 4 0 0 0 .5-8 6 6 0 0 0-11.5-.5A4.3 4.3 0 0 0 7 14zM8 17.5h.01M12 17.5h.01M16 17.5h.01M10 20.5h.01M14 20.5h.01",
    frost: "M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6M9.5 4l2.5 2.3L14.5 4M9.5 20l2.5-2.3 2.5 2.3",
    cow: "M8 9c0-1.5 1.5-2.5 4-2.5s4 1 4 2.5l-1 7a3 3 0 0 1-6 0zM8 9.5C5.5 10.5 4 9.5 3 8c2-1 4-.5 5 .5M16 9.5c2.5 1 4 0 5-1.5-2-1-4-.5-5 .5M8.5 7C7 6 6.5 4.5 7 3M15.5 7C17 6 17.5 4.5 17 3M10.5 16h.01M13.5 16h.01",
    sheep: "M7 16a3.5 3.5 0 0 1-1-6.5 4 4 0 0 1 6-3 4 4 0 0 1 5.5 3.5A3.5 3.5 0 0 1 16 16zM9 16v4M14.5 16v4M17 9.5l3.5 1-1 3-2.5.5",
    pig: "M12 5a7 7 0 0 1 7 7 7 7 0 0 1-14 0 7 7 0 0 1 7-7zM6.5 7.5L5 3.5l4.5 2M17.5 7.5L19 3.5l-4.5 2M8.5 14a3.5 2.5 0 0 0 7 0 3.5 2.5 0 0 0-7 0zM11 14h.01M13 14h.01M9 10h.01M15 10h.01",
    heap: "M2 20h20M4 20c1-4 3-5 4.5-7S11 9 12.5 9s2.5 2 3.5 4 3.5 3 4 7M10 15h.01M13.5 13h.01M14.5 17h.01",
    // Terrain tools
    flatten: "M2 18h20M6 5v8M6 13l-2-2M6 13l2-2M18 5v8M18 13l-2-2M18 13l2-2",
    raise: "M2 20c5 0 6-7 10-7s5 7 10 7M12 9V3M12 3L9.5 5.5M12 3l2.5 2.5",
    smooth: "M2 9c3-5 5 5 8 0s5 5 8 0c1-1.5 2.5-2 4-1M2 17c6-3 14-3 20 0",
} as const;

export type IconName = keyof typeof PATHS;

/** A small drawing, for a button. It says nothing to a screen reader: the button's text or title does. */
export function icon(name: IconName): SVGSVGElement {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", PATHS[name]);
    svg.append(path);
    return svg;
}

/** The drawing for each build tool. Surfaces and roads show their color instead. */
export const TOOL_ICONS: Partial<Record<Exclude<Tool, null>, IconName>> = {
    field: "fields",
    "vehicle-barn": "barn",
    "combine-barn": "barn",
    "parking-small": "parking",
    "parking-large": "parking",
    "combine-parking": "parking",
    "carport-small": "covered",
    "carport-large": "covered",
    farmhouse: "house",
    "workers-cabin": "cabin",
    "livestock-barn": "cow",
    "sheep-barn": "sheep",
    pigsty: "pig",
    "manure-store": "heap",
    shed: "barn",
    greenhouse: "greenhouse",
    silo: "silo",
    "flat-storage": "flat-storage",
    "hay-shelter": "shelter",
    "slurry-tank": "tank",
    "water-tank": "tank",
    "water-pump": "pump",
    sprinkler: "sprinkler",
    "seed-silo": "hopper",
    "fertilizer-silo": "hopper",
    "liquid-tank": "tank",
    "seed-plant": "seeds",
    "grain-mill": "mill",
    dairy: "cheese",
    spinnery: "cloth",
    butcher: "meat",
    market: "market",
    hedge: "hedge",
    "wood-fence": "fence",
    "wire-fence": "wire",
    gate: "gate",
    oak: "tree",
    birch: "birch",
    spruce: "spruce",
    bush: "bush",
    "flowering-bush": "flower",
    "clear-plants": "clear",
    flatten: "flatten",
    raise: "raise",
    smooth: "smooth",
};
