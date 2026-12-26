// Catalog content: 5 fictional brands, 30 models. Prices in EUR.
// `look` describes the shoe for image generation; every design is original (no real brand marks or silhouettes).

export type Fit = 'runs_small' | 'true_to_size' | 'runs_large';

export type BrandData = { slug: string; name: string; category: string; tagline: string; logoPrompt: string };

export type ModelData = {
  slug: string;
  brand: string; // brand slug
  name: string;
  colour: string;
  price: number;
  salePrice?: number;
  description: string;
  materials: string;
  look: string;
  fit: Fit; // how the model tends to fit; drives seeded review fit votes
};

export const SIZES = [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46];

export const BRANDS: BrandData[] = [
  {
    slug: 'knotwork', name: 'Knotwork', category: 'Lifestyle',
    tagline: 'Everyday sneakers in canvas, suede and leather.',
    logoPrompt: 'a simple loop-knot symbol made of one continuous line, next to the word "KNOTWORK" in a rounded geometric sans-serif',
  },
  {
    slug: 'northpace', name: 'Northpace', category: 'Running',
    tagline: 'Road running shoes for daily miles and race day.',
    logoPrompt: 'an abstract upward arrow formed by two slanted parallel strokes, next to the word "NORTHPACE" in a bold italic condensed sans-serif',
  },
  {
    slug: 'ondra', name: 'Ondra', category: 'Basketball · limited releases',
    tagline: 'Court shoes released in small, numbered drops.',
    logoPrompt: 'a bold circular monogram of the letter "O" split by a diagonal line, above the word "ONDRA" in a heavy wide sans-serif',
  },
  {
    slug: 'morrow-lab', name: 'Morrow Lab', category: 'Minimal leather',
    tagline: 'Quiet leather sneakers with nothing extra.',
    logoPrompt: 'the words "MORROW LAB" in a thin, widely letter-spaced minimalist serif, with a small solid square before the text',
  },
  {
    slug: 'tarnhill', name: 'Tarnhill', category: 'Trail',
    tagline: 'Grippy trail shoes for mud, rock and mountain paths.',
    logoPrompt: 'a mountain peak outline with a small lake shape below it, next to the word "TARNHILL" in a sturdy slab-serif',
  },
];

export const MODELS: ModelData[] = [
  // --- Knotwork (lifestyle) ---
  {
    slug: 'knotwork-loop-low', brand: 'knotwork', name: 'Loop Low', colour: 'Chalk / Gum', price: 89,
    description: 'A low-top canvas sneaker for every day. Soft, breathable and easy to wear with anything.',
    materials: 'Upper: organic cotton canvas. Lining: cotton. Outsole: natural gum rubber vulcanised sole.',
    look: 'low-top vulcanised canvas lifestyle sneaker, chalk off-white canvas upper, natural honey-brown gum rubber sole with a thin foxing stripe, flat cotton laces, rounded toe',
    fit: 'runs_large',
  },
  {
    slug: 'knotwork-loop-high', brand: 'knotwork', name: 'Loop High', colour: 'Black / Ecru', price: 99,
    description: 'The Loop in a high-top cut with a padded collar. Holds the ankle without feeling stiff.',
    materials: 'Upper: heavyweight cotton canvas. Lining: cotton. Outsole: vulcanised rubber.',
    look: 'high-top canvas sneaker, black canvas upper, thick padded quilted ankle collar in ecru canvas, no rubber toe cap, no side stripes, no ankle patch, six large brass eyelets, chunky ecru crepe-texture sole, ecru laces',
    fit: 'runs_large',
  },
  {
    slug: 'knotwork-daybreak', brand: 'knotwork', name: 'Daybreak', colour: 'Sand Suede', price: 109, salePrice: 85,
    description: 'A soft suede low-top with a slim, light sole. Our warmest-looking everyday shoe.',
    materials: 'Upper: split suede. Lining: recycled polyester mesh. Outsole: rubber cupsole.',
    look: 'slim low-top suede lifestyle sneaker, sand-beige suede upper in one piece, tonal stitching, thin off-white cupsole, tan waxed laces',
    fit: 'true_to_size',
  },
  {
    slug: 'knotwork-courtline', brand: 'knotwork', name: 'Courtline', colour: 'White / Forest', price: 119,
    description: 'A clean leather court shoe with a green suede wrap around the base. Smart enough for the office.',
    materials: 'Upper: full-grain leather. Lining: leather. Outsole: stitched rubber cupsole.',
    look: 'low-top leather court sneaker, white smooth leather upper with a perforated toe box, a continuous forest-green suede mudguard wrapping around the whole lower edge of the upper, white heel with no tab, white stitched cupsole, white laces, no stripes',
    fit: 'true_to_size',
  },
  {
    slug: 'knotwork-drift-runner', brand: 'knotwork', name: 'Drift Runner', colour: 'Grey / Teal', price: 115, salePrice: 92,
    description: 'A retro-style runner made for walking, not racing. Layered suede and mesh with a cushioned sole.',
    materials: 'Upper: suede and nylon mesh. Lining: textile. Midsole: EVA foam. Outsole: rubber.',
    look: 'retro jogging-style lifestyle sneaker, light grey nylon mesh base with layered grey suede overlays shaped as abstract soft waves, teal suede accents only on the toe tip and the heel, absolutely no letters, numbers, stripes or symbols on the side panels, off-white wedge EVA midsole, thin rubber outsole',
    fit: 'true_to_size',
  },
  {
    slug: 'knotwork-slipknot', brand: 'knotwork', name: 'Slipknot', colour: 'Navy Canvas', price: 79,
    description: 'A laceless canvas slip-on with a wide elastic strap across the instep. On and off in a second.',
    materials: 'Upper: cotton canvas with elastic strap. Lining: cotton. Outsole: gum rubber.',
    look: 'laceless canvas slip-on sneaker, navy blue canvas upper, one wide navy elastic strap across the instep, rounded moccasin-style toe seam, natural gum rubber sole with no stripes',
    fit: 'runs_large',
  },

  // --- Northpace (running) ---
  {
    slug: 'northpace-tempo-3', brand: 'northpace', name: 'Tempo 3', colour: 'Volt / Black', price: 139,
    description: 'A light, springy trainer for tempo runs and intervals. Firm enough to push, soft enough for long sessions.',
    materials: 'Upper: engineered mesh. Midsole: supercritical foam. Outsole: blown rubber.',
    look: 'lightweight road running shoe, bright volt-yellow engineered mesh upper, black heel counter and laces, sculpted white foam midsole with a slight rocker, black rubber outsole pods',
    fit: 'true_to_size',
  },
  {
    slug: 'northpace-cadence', brand: 'northpace', name: 'Cadence', colour: 'Ice Blue', price: 129,
    description: 'A neutral daily running shoe with balanced cushioning. Good for most runners and most runs.',
    materials: 'Upper: recycled knit mesh. Midsole: EVA blend foam. Outsole: rubber.',
    look: 'neutral daily road running shoe, pale ice-blue knit mesh upper, white padded tongue and collar, white foam midsole, light grey rubber outsole',
    fit: 'true_to_size',
  },
  {
    slug: 'northpace-longhaul', brand: 'northpace', name: 'Longhaul', colour: 'Graphite / Orange', price: 159,
    description: 'Our most cushioned shoe, made for long runs and recovery days. Tall, stable and soft.',
    materials: 'Upper: double-layer mesh. Midsole: dual-density foam. Outsole: high-abrasion rubber.',
    look: 'max-cushion road running shoe, graphite dark grey mesh upper, very thick stacked white and orange foam midsole, wide stable base, orange laces',
    fit: 'true_to_size',
  },
  {
    slug: 'northpace-sprintline', brand: 'northpace', name: 'Sprintline', colour: 'Red / White', price: 169, salePrice: 135,
    description: 'A racing shoe with a carbon-fibre plate for 5K to marathon. Snug and fast.',
    materials: 'Upper: monofilament mesh. Midsole: PEBA foam with carbon-fibre plate. Outsole: thin rubber.',
    look: 'carbon-plated road racing shoe, translucent red monofilament mesh upper, tall white foam midsole with aggressive rocker toe, thin white laces',
    fit: 'runs_small',
  },
  {
    slug: 'northpace-easy-mile', brand: 'northpace', name: 'Easy Mile', colour: 'Stone', price: 119,
    description: 'A comfortable, durable shoe for easy runs and long walks. Muted colours that work off the track too.',
    materials: 'Upper: recycled mesh. Midsole: EVA foam. Outsole: rubber.',
    look: 'comfortable everyday running shoe, warm stone-beige mesh upper, tonal overlays, cream foam midsole, light brown rubber outsole',
    fit: 'true_to_size',
  },
  {
    slug: 'northpace-nightpace', brand: 'northpace', name: 'Nightpace', colour: 'Black Reflective', price: 145, salePrice: 116,
    description: 'A daily trainer with a fully reflective upper for winter evenings. Seen by cars, built for cold roads.',
    materials: 'Upper: mesh with reflective print. Midsole: EVA blend foam. Outsole: rubber with winter-grip compound.',
    look: 'road running shoe, black mesh upper with silver reflective pattern, black foam midsole, dark grey rubber outsole with small lugs',
    fit: 'true_to_size',
  },

  // --- Ondra (basketball, limited releases) ---
  {
    slug: 'ondra-vault-1', brand: 'ondra', name: 'Vault 1', colour: 'White / Royal', price: 179,
    description: 'The first Ondra court shoe. Responsive cushioning and strong side support for hard cuts.',
    materials: 'Upper: synthetic leather and mesh. Midsole: foam with heel airbag. Outsole: herringbone rubber.',
    look: 'mid-top basketball shoe, white synthetic leather upper, royal blue wrap-around side panel, padded collar, white foam midsole, royal blue herringbone-pattern outsole',
    fit: 'runs_small',
  },
  {
    slug: 'ondra-vault-1-mid-midnight', brand: 'ondra', name: 'Vault 1 Mid "Midnight"', colour: 'Black / Gold', price: 199,
    description: 'A limited Vault 1 in black nubuck with gold details. Numbered on the insole.',
    materials: 'Upper: nubuck leather. Midsole: foam with heel airbag. Outsole: herringbone rubber.',
    look: 'mid-top basketball shoe, black nubuck upper, small metallic gold accents on eyelets and heel, black midsole, gum-brown outsole',
    fit: 'runs_small',
  },
  {
    slug: 'ondra-rimshot', brand: 'ondra', name: 'Rimshot', colour: 'Cream / Burgundy', price: 189,
    description: 'A low-cut guard shoe for quick players. Light, close to the floor and grippy.',
    materials: 'Upper: knit with synthetic overlays. Midsole: responsive foam. Outsole: rubber.',
    look: 'low-top basketball shoe, cream knit upper, burgundy synthetic overlays at toe and heel, cream midsole, burgundy outsole with wavy traction pattern',
    fit: 'runs_small',
  },
  {
    slug: 'ondra-skyhook', brand: 'ondra', name: 'Skyhook', colour: 'Grey / Infrared', price: 219,
    description: 'A high-top made for big players. Maximum ankle support and impact protection.',
    materials: 'Upper: leather and ballistic mesh. Midsole: dual-density foam. Outsole: rubber.',
    look: 'high-top basketball shoe, light grey leather and mesh upper, infrared-red ankle strap with velcro, chunky grey midsole, infrared outsole',
    fit: 'runs_small',
  },
  {
    slug: 'ondra-baseline-low', brand: 'ondra', name: 'Baseline Low', colour: 'White / Mint', price: 159, salePrice: 129,
    description: 'A low court shoe that works on and off the court. Clean leather with a mint heel.',
    materials: 'Upper: leather. Midsole: foam. Outsole: rubber cupsole.',
    look: 'low-top basketball-inspired court sneaker, white leather upper, mint green heel panel and lace tips, white rubber cupsole with mint outsole',
    fit: 'true_to_size',
  },
  {
    slug: 'ondra-postgame', brand: 'ondra', name: 'Postgame', colour: 'Triple Black', price: 229,
    description: 'The top of the Ondra line. Full-length cushioning in an all-black release.',
    materials: 'Upper: premium leather and knit. Midsole: full-length foam with cushioning unit. Outsole: rubber.',
    look: 'high-top premium basketball shoe, all-black leather and knit upper, black midsole with visible cushioning window, black outsole',
    fit: 'runs_small',
  },

  // --- Morrow Lab (minimal leather) ---
  {
    slug: 'morrow-lab-form-01', brand: 'morrow-lab', name: 'Form 01', colour: 'White', price: 149,
    description: 'A minimal white leather sneaker. No logos, no fuss, made to age well.',
    materials: 'Upper: full-grain Italian leather. Lining: calf leather. Outsole: stitched natural rubber.',
    look: 'minimal low-top leather sneaker, plain clean white full-grain leather upper with no logos, white stitched rubber cupsole, flat white waxed laces',
    fit: 'true_to_size',
  },
  {
    slug: 'morrow-lab-form-hi', brand: 'morrow-lab', name: 'Form Hi', colour: 'Black', price: 169,
    description: 'Form 01 in a high-top cut. All black for a sharp, simple look.',
    materials: 'Upper: full-grain leather. Lining: calf leather. Outsole: stitched rubber.',
    look: 'minimal high-top leather sneaker, plain black smooth leather upper, black stitched rubber cupsole, black waxed laces, no logos',
    fit: 'true_to_size',
  },
  {
    slug: 'morrow-lab-tan-derby', brand: 'morrow-lab', name: 'Derby Sneaker', colour: 'Tan', price: 179,
    description: 'Derby-style lacing on a sneaker sole. Between a dress shoe and a sneaker.',
    materials: 'Upper: vegetable-tanned leather. Lining: leather. Outsole: crepe rubber.',
    look: 'minimal leather sneaker with derby-style open lacing, tan vegetable-tanned leather upper, cream crepe rubber sole, brown waxed laces',
    fit: 'true_to_size',
  },
  {
    slug: 'morrow-lab-line', brand: 'morrow-lab', name: 'Line', colour: 'Off-white / Grey Suede', price: 159,
    description: 'Off-white leather with a single grey suede heel panel. Simple, with one detail.',
    materials: 'Upper: leather with suede heel. Lining: leather. Outsole: stitched rubber.',
    look: 'minimal low-top sneaker, off-white smooth leather upper, light grey suede heel panel, off-white stitched rubber cupsole, no logos',
    fit: 'true_to_size',
  },
  {
    slug: 'morrow-lab-monolith', brand: 'morrow-lab', name: 'Monolith', colour: 'Bone', price: 199,
    description: 'One piece of leather wrapped around a thick sole. Our most architectural shoe.',
    materials: 'Upper: one-piece full-grain leather. Lining: leather. Outsole: thick rubber.',
    look: 'minimal chunky leather sneaker, bone off-white one-piece leather upper with very few seams, thick flat bone rubber sole, tonal laces',
    fit: 'runs_large',
  },
  {
    slug: 'morrow-lab-fold', brand: 'morrow-lab', name: 'Fold', colour: 'Taupe Nubuck', price: 165, salePrice: 132,
    description: 'Soft nubuck with a folded tongue detail. Warm in colour and texture.',
    materials: 'Upper: nubuck leather. Lining: leather. Outsole: stitched rubber.',
    look: 'minimal low-top sneaker, taupe nubuck leather upper, tongue folded over the laces, off-white stitched rubber cupsole',
    fit: 'true_to_size',
  },

  // --- Tarnhill (trail) ---
  {
    slug: 'tarnhill-ridgeback', brand: 'tarnhill', name: 'Ridgeback', colour: 'Olive / Black', price: 149,
    description: 'An all-round trail shoe with deep lugs and a rock plate. For mixed mountain paths.',
    materials: 'Upper: ripstop mesh with TPU overlays. Midsole: EVA foam with rock plate. Outsole: rubber, 5 mm lugs.',
    look: 'trail running shoe, olive green ripstop mesh upper, black protective toe bumper, black midsole, aggressive black rubber outsole with deep lugs',
    fit: 'true_to_size',
  },
  {
    slug: 'tarnhill-scree-wp', brand: 'tarnhill', name: 'Scree WP', colour: 'Slate / Lime', price: 169,
    description: 'A waterproof trail shoe for wet and cold days. Membrane keeps your feet dry.',
    materials: 'Upper: mesh with waterproof membrane. Midsole: EVA foam. Outsole: sticky rubber, 4 mm lugs.',
    look: 'waterproof trail running shoe, slate grey mesh upper, lime green lace loops and heel pull, grey midsole, dark rubber outsole with multidirectional lugs',
    fit: 'true_to_size',
  },
  {
    slug: 'tarnhill-fellrunner', brand: 'tarnhill', name: 'Fellrunner', colour: 'Orange / Slate', price: 139, salePrice: 111,
    description: 'A light, low shoe for fast runs on soft ground. Very grippy in mud.',
    materials: 'Upper: lightweight mesh. Midsole: thin EVA foam. Outsole: rubber, 6 mm lugs.',
    look: 'low-profile fell running shoe, bright orange mesh upper, slate grey overlays, thin midsole, very deep pointed rubber lugs',
    fit: 'runs_small',
  },
  {
    slug: 'tarnhill-switchback', brand: 'tarnhill', name: 'Switchback', colour: 'Sand / Brown', price: 159,
    description: 'A hiking shoe that feels like a trail runner. Stable and comfortable all day.',
    materials: 'Upper: suede and mesh. Midsole: EVA foam. Outsole: rubber.',
    look: 'low hiking shoe, sand suede and mesh upper, brown leather toe cap, brown rubber midsole wrap, chunky lugged outsole, round laces',
    fit: 'true_to_size',
  },
  {
    slug: 'tarnhill-moraine', brand: 'tarnhill', name: 'Moraine', colour: 'Blue / Grey', price: 145,
    description: 'A cushioned trail shoe for long distances. Comfort over rough ground.',
    materials: 'Upper: engineered mesh. Midsole: cushioned foam. Outsole: rubber, 4 mm lugs.',
    look: 'cushioned trail running shoe, deep blue engineered mesh upper, grey overlays, thick grey midsole, rubber outsole with medium lugs',
    fit: 'true_to_size',
  },
  {
    slug: 'tarnhill-cairn-mid', brand: 'tarnhill', name: 'Cairn Mid', colour: 'Charcoal', price: 179, salePrice: 143,
    description: 'A mid-cut hiking shoe with ankle support. For rocky trails and heavier packs.',
    materials: 'Upper: nubuck and mesh with waterproof membrane. Midsole: EVA foam. Outsole: rubber.',
    look: 'mid-cut hiking boot-sneaker, charcoal nubuck and mesh upper, padded ankle collar, metal speed-lace hooks, dark grey midsole, deep lugged outsole',
    fit: 'true_to_size',
  },
];
