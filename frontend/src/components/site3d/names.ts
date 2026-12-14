/**
 * Names shown when pointing at / clicking the landscape, as written in the landscape presentation.
 * Areas are in site feet (x → east, z → south), measured from the landscape architect's model.
 */
type Shape = ["r", number, number, number, number] | ["c", number, number, number] | ["p", [number, number][]];

/** Park extents: used for the second line of the name and to zoom in on a park. */
export const PARKS: Record<string, [number, number, number, number]> = {
  "Park A": [-458, -318, -386, -186],
  "Park B": [-344, -45, -155, 414],
  "Central Park": [-119, -155, 249, -65],
  "Park C": [-62, 453, -15, 479],
  "Park D": [65, 520, 205, 562],
  "Park E": [326, 446, 452, 496],
  "Park F": [405, 130, 453, 168],
  "Park G": [400, -192, 456, -145],
  "Park H": [326, -581, 451, -541],
};

const FEATURES: [string, Shape][] = [
  // PARK A
  ["Pickleball / Badminton Court", ["r", -438, -311, -412, -261]],
  ["Seating Deck with Ring Canopy", ["c", -445, -298, 9.5]],
  ["Senior Citizen Seating Plaza with Pergola", ["c", -425, -249, 11]],
  ["Entrance Plantation", ["p", [[-442, -238], [-411, -238], [-409, -215], [-382, -184], [-416, -184]]]],
  // PARK B (part 1)
  ["Pool Area – Main Pool & Kid's Pool", ["r", -290, -42, -262, 5]],
  ["Changing Rooms", ["r", -340, -34, -296, 12]],
  ["Pool Party Lawn with Stage", ["r", -262, -42, -212, 22]],
  ["Pickle Ball Court", ["r", -293, 15, -267, 74]],
  ["Multipurpose Court (Basketball, Box Cricket, Futsal)", ["r", -266, 20, -209, 122]],
  ["Long Tennis Practice Net", ["r", -253, 128, -175, 167]],
  ["Stepped Seating", ["r", -297, 75, -262, 166]],
  ["Outdoor Gym", ["p", [[-338, 12], [-296, 12], [-296, 76], [-312, 76]]]],
  ["Seating with Plantation", ["r", -226, -42, -205, 128]],
  ["Sand Pit (Kid's Play Area)", ["r", -258, 181, -207, 280]],
  ["Deck with Gazebo", ["r", -241, 168, -225, 182]],
  // PARK B (part 2)
  ["Skating Rink", ["r", -192, 311, -156, 368]],
  ["Entrance Deck with Pergola (CNC-cut Wooden Canopy)", ["r", -168, 369, -154, 396]],
  ["Seating with Lawn and Stepping Stones", ["r", -205, 298, -150, 312]],
  // CENTRAL PARK
  ["Park Entrance-1", ["r", -74, -156, -56, -141]],
  ["Park Entrance-2", ["r", -9, -79, 9, -63]],
  ["Park Entrance-3", ["r", 121, -156, 139, -141]],
  ["Park Entrance-4", ["r", 121, -79, 139, -63]],
  ["Park Entrance-5", ["r", 236, -118, 250, -100]],
  ["Lawn with OAT and Stage", ["r", -100, -140, -42, -117]],
  ["Stage with Screen Wall & Climbing Wall", ["r", -96, -122, -42, -107]],
  ["Sand Pit (Kid's Play Area)", ["r", -100, -107, -55, -82]],
  ["Parent Seating with Pergola", ["r", -55, -110, -34, -82]],
  ["Elder Seating Area with Stepping Stones", ["r", -50, -137, -22, -82]],
  ["Mound with Specimen Plant", ["r", -21, -136, -12.5, -86]],
  ["Fin Feature Wall (Corten Steel Finish)", ["r", -12.6, -136, -10.5, -86]],
  ["Lawn with Stage", ["r", -12, -121, 3, -97]],
  ["Deck with Pergola", ["r", 9, -151, 57, -141]],
  ["Lawn with Meditation Area", ["r", 3, -138, 118, -82]],
  ["Deck with Pergola", ["r", 118, -116, 143, -82]],
  ["Seating with Plantation", ["r", 141, -135, 166, -110]],
  ["Lawn with Stepping Stones and Random Seating", ["r", 166, -128, 232, -82]],
  // PARK C
  ["Deck with Seating Area", ["r", -45, 458, -14, 474]],
  // PARK D
  ["Star Garden – Seating with Fruit Trees", ["r", 80, 518, 192, 563]],
  // PARK E
  ["Entrance Deck with Pergola", ["r", 380, 456, 410, 475]],
  ["Gravel Bed with Stepping Stones", ["r", 387, 453, 411, 467]],
  ["EPDM Flooring (Kid's Play Area)", ["r", 327, 465, 386, 497]],
  // PARK F
  ["Lawn with Seating & Flower Garden", ["c", 418, 149, 11]],
  ["Lawn with Seating & Flower Garden", ["c", 441, 149, 11]],
  ["Reflexology Pathway", ["r", 404, 133, 456, 166]],
  // PARK G
  ["Parametric Fin Pergola Seating", ["r", 417, -162, 424, -150]],
  ["Parametric Fin Pergola Seating", ["r", 430, -174, 448, -163]],
  ["Parametric Fin Pergola Seating", ["r", 431, -181, 445, -175]],
  ["Sharp Broken Paving with Lawn (Grey Mahogany Granite)", ["r", 404, -191, 456, -150]],
  // PARK H
  ["Deck with Gazebo", ["r", 437, -581, 449, -539]],
  ["Cricket Practice Net", ["r", 349, -577, 431, -540]],
];

/** Plain names for the model's materials, used where no named feature covers the point. */
const MATERIAL_NAMES: [RegExp, string][] = [
  [/^LAWN|^LAND|^PLOT/i, "Lawn"],
  [/PLANTATION|GREENRY/i, "Plantation"],
  [/MOUND/i, "Mound"],
  [/STONE BAND/i, "Stone Band"],
  [/PLANTER WALL|planter wall/i, "Planter Wall"],
  [/COMPOUND WALL/i, "Compound Wall"],
  [/murram/i, "Murram Pathway"],
  [/CENTRAL PARK PATHWAY|^PATHWAY/i, "Pathway (Tandoor Stone)"],
  [/ENTRY PAVING/i, "Entrance Paving"],
  [/PAVED AREA/i, "Paved Area"],
  [/crazy paving|SENIOR CITIZEN PLAZA PAVING/i, "Crazy Paving"],
  [/REFLEXOLOGY/i, "Reflexology Pathway"],
  [/GRAVEL/i, "Gravel Bed"],
  [/STEPPING STONE \(SEATING\)/i, "Stepping Stone Seating"],
  [/STEPPING STONES SHARP/i, "Sharp Broken Paving"],
  [/STEPPING STONE/i, "Stepping Stones (Black & White Granite)"],
  [/SEAT/i, "Seating"],
  [/GAZEBO/i, "Gazebo"],
  [/DECK|ENTRY|Pool Deck/i, "Deck (Anti-skid Wooden Tiles)"],
  [/PERGOLA|WOODEN PIECES|cnc|FINS-2/i, "Pergola"],
  [/MS FINS|SEATNG FINS/i, "MS Fins"],
  [/SCREEN WALL/i, "Screen Wall"],
  [/BRICKWALL/i, "Brick Wall"],
  [/CLIMBING/i, "Climbing Wall"],
  [/MAIN POOL|GLASS MOSAIC/i, "Swimming Pool"],
  [/SHOWER|UTILITY/i, "Changing Rooms"],
  [/EPDM/i, "EPDM Flooring (Kid's Play Area)"],
  [/SAND PIT/i, "Sand Pit"],
  [/STAGE/i, "Stage (Tandoor Stone Finish)"],
  [/SKATING|RINK/i, "Skating Rink"],
  [/Court|COURT|net pole|white marker|Bball|PLAYCOURT/i, "Court"],
  [/fence|Fencing|RAILING/i, "Fence / Railing"],
  [/skp avat|^\*?\d+$|^_\d+|\[0020_Red\]$/i, "Creepers"],
  [/Elephant|Color|^\[0|Yellow|Charcoal|Aluminum|Metal|Steel|Cromado|^_/i, "Play Equipment"],
];

const inShape = (s: Shape, x: number, z: number) => {
  if (s[0] === "r") return x >= s[1] && x <= s[3] && z >= s[2] && z <= s[4];
  if (s[0] === "c") return (x - s[1]) ** 2 + (z - s[2]) ** 2 <= s[3] ** 2;
  const p = s[1]; let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
};
const areaOf = (s: Shape) => (s[0] === "r" ? (s[3] - s[1]) * (s[4] - s[2]) : s[0] === "c" ? Math.PI * s[3] ** 2 : 1e4);

export function parkAt(x: number, z: number) {
  for (const [name, [x0, z0, x1, z1]] of Object.entries(PARKS)) if (x >= x0 - 6 && x <= x1 + 6 && z >= z0 - 6 && z <= z1 + 6) return name;
  return undefined;
}

/** The presentation name of what is at (x, z), given the model material hit there. */
export function featureName(material: string, x: number, z: number) {
  // walls and planting that run along the whole boundary keep their plain names
  if (!/COMPOUND WALL/i.test(material)) {
    let best: [string, number] | null = null;
    for (const [name, s] of FEATURES) if (inShape(s, x, z) && (!best || areaOf(s) < best[1])) best = [name, areaOf(s)];
    if (best) return best[0];
  }
  const m = material.replace(/\*$/, "").trim();
  for (const [re, name] of MATERIAL_NAMES) if (re.test(m)) return name;
  return m.replace(/[[\]_]/g, " ").trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}
