export interface StoryMission {
  id: number;
  chapter: string;
  title: string;
  subtitle: string;
  location: string;
  timeOfDay: string;
  cineTitle: string;
  briefing: string;
  threat: string;
  objectives: string[];
  epilogueWho: string;
  epilogue: string;
  mood: {
    sunColor: number;
    sunIntensity: number;
    exposure: number;
    gradeTint: [number, number, number];
    skyWarmth: number;
  };
}

export interface MissionProgress {
  completed: boolean;
  bestScore: number;
  bestRank: string;
}

export type CampaignSave = Record<number, MissionProgress>;

const CAMPAIGN_KEY = "saltwing-campaign-v1";

export const MISSIONS: StoryMission[] = [
  {
    id: 0,
    chapter: "Chapter I",
    title: "First Light",
    subtitle: "Slip the radar net and break the coastal listening post",
    location: "Southern Shoals",
    timeOfDay: "06:15 · Dawn",
    cineTitle: "Chapter I · First Light",
    briefing:
      "Three hours ago, the Iron Tide armada seized the Halden archipelago and cut every coastal distress channel. You're flying Saltwing—a fast courier refitted with twin autocannons and lock-on missiles. Stay low through the sea stacks, scatter the scout patrol, and destroy Listening Relay Alpha so fleet command can hear us again.",
    threat: "Coastal radar canyon · 4 scout interceptors · 1 shielded relay tower",
    objectives: [
      "Fly low through all 6 canyon beacon gates",
      "Destroy the coastal scout interceptor patrol",
      "Break the 3 shield pylons and destroy Listening Relay Alpha",
    ],
    epilogueWho: "Maren",
    epilogue:
      "Signal's punching through, Saltwing! Command has our distress call—but three heavy storm relays deeper in the strait are still blinding the fleet.",
    mood: {
      sunColor: 0xffdcae,
      sunIntensity: 4.3,
      exposure: 0.82,
      gradeTint: [0.015, 0.005, -0.01],
      skyWarmth: 0.0,
    },
  },
  {
    id: 1,
    chapter: "Chapter II",
    title: "Broken Signal",
    subtitle: "Dismantle the three storm relays jamming the strait",
    location: "The Three Atolls",
    timeOfDay: "11:40 · High Sun",
    cineTitle: "Chapter II · Broken Signal",
    briefing:
      "With our outer beacon back online, long-range scopes have pinned down three deep-water Storm Relays blanketing the entire Halden strait in static. Each fortress bristles with flak turrets and scrambles fighters as soon as you close in. Hit them in any order—shatter their pylons, burn their cores, and open the sea lane.",
    threat: "3 fortified storm relays · Flak batteries · Scrambling QRF wings",
    objectives: [
      "Destroy Storm Relay Alpha in the West Shoals",
      "Destroy Storm Relay Bravo at the East Atoll",
      "Destroy Storm Relay Charlie at the North Reef",
    ],
    epilogueWho: "Ives",
    epilogue:
      "All three towers are sinking! Wait—my radar just lit up red. Something massive is pushing through the northern squall line with a full fighter screen.",
    mood: {
      sunColor: 0xfff2dc,
      sunIntensity: 4.6,
      exposure: 0.86,
      gradeTint: [-0.01, 0.008, 0.018],
      skyWarmth: -0.25,
    },
  },
  {
    id: 2,
    chapter: "Chapter III",
    title: "Iron Curtain",
    subtitle: "Ambush the vanguard and crack the harbor flak spire",
    location: "Red Cliff Narrows",
    timeOfDay: "17:50 · Amber Dusk",
    cineTitle: "Chapter III · Iron Curtain",
    briefing:
      "The armada's flagship is descending toward Halden Harbor behind an iron wall of heavy interceptors and a reinforced flak bastion. Thread the dusk approach narrows to catch their vanguard off balance, tear apart their lead wing, then dismantle the Flak Spire and its Ace Guard before the flagship arrives.",
    threat: "Low-altitude approach · 2 elite fighter waves · Heavy 4-turret Flak Spire",
    objectives: [
      "Fly the 4 dusk ambush beacons through the narrows",
      "Eliminate the vanguard interceptor squadron",
      "Destroy the fortified Flak Spire and its Ace Guard",
    ],
    epilogueWho: "Maren",
    epilogue:
      "Their vanguard's broken and the harbor approach is wide open. Check your cannons and climb above the cloud deck—the Colossus is right over the bay.",
    mood: {
      sunColor: 0xffa65c,
      sunIntensity: 4.4,
      exposure: 0.8,
      gradeTint: [0.055, 0.005, -0.035],
      skyWarmth: 0.45,
    },
  },
  {
    id: 3,
    chapter: "Chapter IV",
    title: "Fall of the Colossus",
    subtitle: "Bring down the 600-meter aerial dreadnought over Halden Bay",
    location: "Halden Bay",
    timeOfDay: "19:20 · Storm Twilight",
    cineTitle: "Chapter IV · Colossus",
    briefing:
      "This is the heart of the blockade: the 600-meter aerial dreadnought Colossus, armed with eight heavy batteries and three shielded reactors. Break through her escort flight, strip every gun turret along her deck and belly to collapse the reactor shields, then detonate all three cores and send her into the sea.",
    threat: "Dreadnought Colossus · 8 heavy turrets · 3 shielded reactors · Escort wings",
    objectives: [
      "Break through the Colossus escort screen",
      "Strip all 8 deck and ventral gun batteries",
      "Destroy all 3 exposed reactors and bring down the Colossus",
    ],
    epilogueWho: "Maren",
    epilogue:
      "Colossus is gone. Halden Bay is free—and the whole coast heard you come through. Welcome home, Saltwing.",
    mood: {
      sunColor: 0xff8d5e,
      sunIntensity: 3.9,
      exposure: 0.76,
      gradeTint: [0.035, -0.012, 0.025],
      skyWarmth: 0.65,
    },
  },
];

export function loadCampaign(): CampaignSave {
  try {
    const raw = localStorage.getItem(CAMPAIGN_KEY);
    return raw ? (JSON.parse(raw) as CampaignSave) : {};
  } catch {
    return {};
  }
}

export function saveMissionResult(id: number, score: number, rank: string): CampaignSave {
  const cur = loadCampaign();
  const prev = cur[id];
  const order = ["C", "B", "A", "S"];
  const bestRank =
    prev && order.indexOf(prev.bestRank) > order.indexOf(rank) ? prev.bestRank : rank;
  cur[id] = {
    completed: true,
    bestScore: Math.max(prev?.bestScore ?? 0, score),
    bestRank,
  };
  try {
    localStorage.setItem(CAMPAIGN_KEY, JSON.stringify(cur));
  } catch {
    /* storage blocked */
  }
  return cur;
}

export function nextStoryMissionId(save: CampaignSave): number {
  for (const m of MISSIONS) {
    if (!save[m.id]?.completed) return m.id;
  }
  return 0;
}
