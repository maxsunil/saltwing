export type AircraftId = "saltwing" | "gemini-neon" | "valkyrie" | "ironclad" | "solaris";

export interface AircraftSpec {
  id: AircraftId;
  name: string;
  code: string;
  role: string;
  description: string;
  swatch: [string, string, string]; // [primary, secondary, accent glow]
  stats: {
    cruiseSpeed: number;  // internal units/s (~*3.6 km/h)
    boostSpeed: number;
    brakeSpeed: number;
    hull: number;
    shield: number;
    agility: number;      // multiplier on turn rates
    missiles: number;     // max rack capacity (4..6)
    gunDamage: number;
    gunCooldown: number;
  };
  ratings: {
    speed: number;        // 1..100 for hangar bar display
    agility: number;
    armor: number;
    firepower: number;
  };
  tipColor: [number, number, number];
}

const AIRCRAFT_SAVE_KEY = "saltwing-aircraft-v1";

export const AIRCRAFT_LIST: AircraftSpec[] = [
  {
    id: "gemini-neon",
    name: "Gemini Neon",
    code: "GN-02",
    role: "Stealth Jet",
    description:
      "Obsidian composite twin-boom fighter etched with cyan and magenta plasma rails. Fast lock-on rack, high shields, and surgical handling.",
    swatch: ["#111926", "#00f0ff", "#ff4da6"],
    stats: {
      cruiseSpeed: 64,
      boostSpeed: 205,
      brakeSpeed: 34,
      hull: 95,
      shield: 120,
      agility: 1.12,
      missiles: 6,
      gunDamage: 10.5,
      gunCooldown: 0.068,
    },
    ratings: { speed: 84, agility: 86, armor: 72, firepower: 88 },
    tipColor: [0.15, 0.95, 1.0],
  },
  {
    id: "saltwing",
    name: "Saltwing",
    code: "VX-07",
    role: "Balanced Courier",
    description:
      "Refitted crimson-and-ivory coastal courier with forward-swept wings and twin canted tails. Reliable, forgiving, and balanced for any chapter.",
    swatch: ["#d2411f", "#e8dfcd", "#ff8a63"],
    stats: {
      cruiseSpeed: 60,
      boostSpeed: 185,
      brakeSpeed: 34,
      hull: 100,
      shield: 100,
      agility: 1.0,
      missiles: 4,
      gunDamage: 11,
      gunCooldown: 0.078,
    },
    ratings: { speed: 70, agility: 74, armor: 70, firepower: 70 },
    tipColor: [1.1, 1.08, 1.02],
  },
  {
    id: "valkyrie",
    name: "Valkyrie",
    code: "D-14",
    role: "Delta Interceptor",
    description:
      "Cobalt razor-delta interceptor built for rapid canyon threading and sharp dogfighting turns. Highest top speed and agility in the fleet.",
    swatch: ["#25579b", "#cfd8e3", "#56c7ff"],
    stats: {
      cruiseSpeed: 68,
      boostSpeed: 222,
      brakeSpeed: 36,
      hull: 85,
      shield: 95,
      agility: 1.22,
      missiles: 4,
      gunDamage: 12,
      gunCooldown: 0.072,
    },
    ratings: { speed: 96, agility: 95, armor: 58, firepower: 76 },
    tipColor: [0.65, 0.88, 1.1],
  },
  {
    id: "ironclad",
    name: "Ironclad",
    code: "A-09",
    role: "Heavy Gunship",
    description:
      "Armored straight-wing strike craft built to shrug off flak batteries and crack storm relays. Slowest cruiser, heaviest armor and cannons.",
    swatch: ["#4a593d", "#e3a524", "#ffb647"],
    stats: {
      cruiseSpeed: 54,
      boostSpeed: 162,
      brakeSpeed: 30,
      hull: 145,
      shield: 130,
      agility: 0.86,
      missiles: 6,
      gunDamage: 16,
      gunCooldown: 0.095,
    },
    ratings: { speed: 54, agility: 58, armor: 98, firepower: 96 },
    tipColor: [1.0, 0.96, 0.82],
  },
  {
    id: "solaris",
    name: "Solaris",
    code: "X-11",
    role: "Tri-Jet Striker",
    description:
      "Experimental gold-and-pearl gull-wing striker powered by three vectoring nozzles. Strong shields, quick guns, and five-missile volley.",
    swatch: ["#d99326", "#f4efe2", "#ffe066"],
    stats: {
      cruiseSpeed: 63,
      boostSpeed: 198,
      brakeSpeed: 34,
      hull: 105,
      shield: 115,
      agility: 1.08,
      missiles: 5,
      gunDamage: 13,
      gunCooldown: 0.074,
    },
    ratings: { speed: 80, agility: 82, armor: 78, firepower: 84 },
    tipColor: [1.15, 0.98, 0.65],
  },
];

export function getAircraft(id: string): AircraftSpec {
  return AIRCRAFT_LIST.find((a) => a.id === id) ?? AIRCRAFT_LIST[0];
}

export function loadSelectedAircraft(): AircraftId {
  try {
    const saved = localStorage.getItem(AIRCRAFT_SAVE_KEY);
    if (saved && AIRCRAFT_LIST.some((a) => a.id === saved)) {
      return saved as AircraftId;
    }
  } catch {
    /* storage blocked */
  }
  return "gemini-neon";
}

export function saveSelectedAircraft(id: AircraftId) {
  try {
    localStorage.setItem(AIRCRAFT_SAVE_KEY, id);
  } catch {
    /* storage blocked */
  }
}
