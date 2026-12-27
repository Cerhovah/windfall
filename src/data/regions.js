// Region table (GDD 3.2, 14.2). Coordinates in meters, +x east, -z north. Index = region id used everywhere.
// Ids, keys and centers keep the old order (region blending code is unchanged); names, palettes and fog are new.
// palette        = the dark world the terrain normally shows. Each region keeps one clear hue (채도 20–45%):
//                  들판 황록 · 해안 소금 청회 · 쇠울음골 녹슨 적갈 · 숲 짙은 녹 · 고원 찬 청백 · 깊은목 검보라.
// openLook       = 자유 탐험(open)에서만 쓰는 밝기·색 보정. 플레이어가 있는 곳의 지역 비율로 섞어 sky.js가 읽는다:
//                  tint 색 곱 · sat 채도 더하기 · lift 어두운 표면 들어올리기 · hemi 낮 하늘빛 더하기 · land 건물 보조광(낮).
// harvestPalette = Tailwind Post's original pastel colors, kept verbatim: only harvested land (restore R) uses it.
export const REGIONS = [
  {
    id: 0, key: 'dandelion', name: '낙과 들판', oldName: '민들레 언덕', center: [-480, 480], radius: 380,
    palette: { low: '#5d5a4c', high: '#8f8856', accent: '#e0d8b8', rock: '#59534a', sand: '#9c9478' }, // low는 검사 고정값: 들판의 황록은 terrain.js TINT가 더한다
    harvestPalette: { low: '#6cc24a', high: '#a6e06a', accent: '#ffe066', rock: '#a89f8c', sand: '#efe0a8' },
    openLook: { tint: [0.98, 1.04, 0.98], sat: 0.18, lift: 0.45, hemi: 0, land: 0.08 },
    fog: '#a5a08c', harvestFog: '#cfe8f5', fogMul: 1.0, weather: { type: 'ashRain', chance: 0.3 }, levelMul: 1.0,
    music: 'C', bellKey: 'bell.1',
  },
  {
    id: 1, key: 'coast', name: '소금무덤 해안', oldName: '소금빛 해안', center: [560, 560], radius: 380,
    palette: { low: '#9aa29c', high: '#788a80', accent: '#e4e4da', rock: '#596062', sand: '#bab6a4' },
    harvestPalette: { low: '#efe9da', high: '#d9e6c4', accent: '#5fd0c8', rock: '#b8ada0', sand: '#f4f1ea' },
    openLook: { tint: [0.96, 1.02, 1.04], sat: 0.24, lift: 0.5, hemi: 0.12, land: 0.1 },
    fog: '#93a2a2', harvestFog: '#d6f0f2', fogMul: 1.15, weather: { type: 'seaFog', chance: 0.5 }, levelMul: 1.25,
    music: 'D', bellKey: 'bell.2',
  },
  {
    id: 2, key: 'canyon', name: '쇠울음골', oldName: '붉은바위 협곡', center: [600, -300], radius: 360,
    palette: { low: '#76513c', high: '#8e563c', accent: '#b06e42', rock: '#4a352c', sand: '#987254' },
    harvestPalette: { low: '#e0884e', high: '#d9643a', accent: '#f2a65a', rock: '#a9502f', sand: '#efb47a' },
    openLook: { tint: [1.05, 0.99, 0.94], sat: 0.18, lift: 0.4, hemi: 0.12, land: 0.1 },
    fog: '#9c8270', harvestFog: '#f5dcc4', fogMul: 0.95, weather: { type: 'gust', chance: 0.4 }, levelMul: 1.6,
    music: 'Am', bellKey: 'bell.3',
  },
  {
    id: 3, key: 'forest', name: '젖은 성소 숲', oldName: '안개버섯 숲', center: [-600, -300], radius: 360,
    palette: { low: '#33503a', high: '#3e6146', accent: '#70a074', rock: '#3d3f4a', sand: '#4f5c40' },
    harvestPalette: { low: '#4f8a5a', high: '#3f7a56', accent: '#9be3c2', rock: '#6a6478', sand: '#7a8a5a' },
    openLook: { tint: [0.98, 1.03, 0.99], sat: 0.16, lift: 1.8, hemi: 1.0, land: 0.35 },
    fog: '#5c7066', harvestFog: '#c9d8e8', fogMul: 1.6, weather: { type: 'thickFog', chance: 0.7 }, levelMul: 1.9,
    music: 'F', bellKey: 'bell.4',
  },
  {
    id: 4, key: 'snow', name: '재눈 고원', oldName: '서리등 설원', center: [0, -720], radius: 300,
    palette: { low: '#9aa1ac', high: '#b8bec8', accent: '#7b90ac', rock: '#5e6876', sand: '#a6abb4' },
    harvestPalette: { low: '#eef5ff', high: '#ffffff', accent: '#8ec9ff', rock: '#8f98a8', sand: '#dfe8f2' },
    openLook: { tint: [0.97, 1.0, 1.04], sat: 0.25, lift: 0.3, hemi: 0.05, land: 0.1 },
    fog: '#a9b0bb', harvestFog: '#e4eefa', fogMul: 1.2, weather: { type: 'ashSnow', chance: 1.0 }, levelMul: 2.2,
    music: 'Em', bellKey: 'bell.5',
  },
  {
    id: 5, key: 'peak', name: '깊은목', oldName: '솔바람 봉우리', center: [0, 0], radius: 180,
    palette: { low: '#342f3a', high: '#473f4c', accent: '#8a5cff', rock: '#27232b', sand: '#554c54' },
    harvestPalette: { low: '#8cbf6a', high: '#b9b0c9', accent: '#c9b8ff', rock: '#a59cb4', sand: '#d8d0c0' },
    openLook: { tint: [1.03, 0.97, 1.07], sat: 0.25, lift: 1.7, hemi: 0.9, land: 0.35 },
    fog: '#403a4a', harvestFog: '#e6e0f5', fogMul: 1.3, weather: { type: 'still', chance: 1.0 }, levelMul: 2.6,
    music: 'C', bellKey: 'bell.final',
  },
];

export const REGION_COUNT = REGIONS.length;

// Key places (GDD 14.2). y values are approximate ground heights after stamps. Old keys stay so older
// systems keep resolving; comments give the 낙과 meaning of each spot.
export const PLACES = {
  start: { x: -300, z: 330, y: 135 }, // 착지점 · 선별장 (B1 arena r28)
  sortingField: { x: -300, z: 330, y: 135, r: 28 },
  subwayWreck: { x: -260, z: 360 }, // 객차 잔해 · 자판기 · 승강장 표지판
  postOffice: { x: -524, z: 562 }, // 빈울의 옛 바람우체국 (moved off rest site 3)
  binul: { x: -560, z: 600, y: 22, r: 90 }, // 빈울 (이미 수확된 파스텔 마을)
  sallangri: { x: -560, z: 600, y: 22, r: 90 }, // = binul
  windmills: [[-620, 560], [-600, 640], [-500, 660]], // 조문 풍차 3기 (멈춤)
  windmillCliff: { x: -430, z: 500 },
  bakery: { x: -575, z: 615 },
  sallangTower: { x: -760, z: 380, y: 95, h: 45 }, // 봉화탑 1
  beacon1: { x: -760, z: 380, y: 95 },
  mulbiQuay: { x: 640, z: 700, y: 4, r: 80 }, // 염막
  yeommak: { x: 640, z: 700, y: 4, r: 80 },
  lighthouse: { x: 820, z: 760, y: 18, h: 25 }, // 불지기 등대
  saltHut: { x: 420, z: 640 }, // 소금 갯벌 서쪽 끝 (옛 염전 오두막 자리, 이제 아레나 안)
  saltFlat: { x: 430, z: 660, y: 2, r: 45 }, // 늘봄 좌초 아레나
  drownedShrine: { x: 700, z: 760 }, // 수몰 사당 (해안 동굴)
  pier: { x: 700, z: 720 },
  masts: [[870, 800], [900, 840], [915, 865]], // 뼈 돛대
  needleRock: { x: 930, z: 880, y: 35, h: 20 }, // 봉화탑 2 바늘바위
  guriul: { x: 520, z: -220, y: 35, r: 80 }, // 쇠울음 광산촌
  soeul: { x: 520, z: -220, y: 35, r: 80 },
  soeulPlaza: { x: 520, z: -220, y: 35, r: 24 }, // B4 arena
  bigArch: { x: 760, z: -380 }, // 장부의 문
  ledgerGate: { x: 760, z: -380 },
  archCourse: [[560, -260], [620, -330], [680, -300], [730, -350], [760, -380]],
  highMine: { x: 700, z: -160, y: 120 }, // 과심석 갱도
  oreShaft: { x: 700, z: -160, y: 120 },
  canyonMesa: { x: 800, z: -420, y: 175 }, // 무쇠마름 메사 · 봉화탑 3
  mossnest: { x: -520, z: -200, y: 50, r: 80 }, // 이끼사원
  iki: { x: -520, z: -200, y: 50, r: 80 },
  kingMushroom: { x: -760, z: -460, y: 60, h: 85 }, // 수몰 왕버섯(봉화탑 4는 그 옆 -747, -482)
  foxSpot: { x: -600, z: -330 },
  forestEdge: { x: -400, z: -250 }, // 순례자 길
  pilgrimPath: { x: -400, z: -250 },
  gimseorim: { x: -120, z: -640, y: 240, r: 70 }, // 빙막
  bingmak: { x: -120, z: -640, y: 240, r: 70 },
  iceCave: { x: 40, z: -760 }, // 무명의 굴
  namelessCave: { x: 40, z: -760 },
  lowerCabin: { x: -60, z: -480 }, // 얼어붙은 낙과의 숲
  frozenForest: { x: -60, z: -480 },
  frostRidge: { x: 120, z: -830, y: 360 }, // 봉화탑 5
  beacon5: { x: 120, z: -830, y: 360 },
  summit: { x: 0, z: 0, y: 120 }, // 깊은목 목구멍 바닥 (정상은 더 이상 없다)
  abyss: { x: 0, z: 0, y: 120, rimR: 180, rimY: 330 },
  endfireHut: { x: 0, z: 200, y: 318 }, // 끝불 오두막
  keeperHut: { x: 0, z: 200 }, // legacy alias → 끝불 오두막
  larkIsle: { x: 60, z: -440, y: 560, r: 40 }, // 추락 잔해섬 (2차)
  floatIsles: [[-80, -380, 540, 20], [-40, -500, 600, 18], [110, -360, 585, 22], [150, -500, 550, 16], [-140, -460, 620, 25]],
  whaleColumn: { x: 0, z: -500 },
};
