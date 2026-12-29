# shallot-rts

An RTS-style farming demo built on the [Shallot](https://github.com/dylanebert/shallot) WebGPU engine.

| Main menu | A field's card and the build tools | The menu under Esc |
| --- | --- | --- |
| ![main menu](docs/main-menu.png) | ![screen](docs/screen.png) | ![menu](docs/menu.png) |

| Farmland preset | Highlands preset | 300 fields | Wheat | Harvesting |
| --- | --- | --- | --- | --- |
| ![farmland](docs/farmland.png) | ![highlands](docs/highlands.png) | ![fields](docs/fields.png) | ![wheat](docs/wheat.png) | ![harvest](docs/harvest.png) |

| Vehicle barn | Roads and paths | Depth of field | Trees, bushes and grass |
| --- | --- | --- | --- |
| ![barn](docs/barn.png) | ![roads](docs/roads.png) | ![depth of field](docs/depth-of-field.png) | ![vegetation](docs/vegetation.png) |

| Farm buildings, yards and fences | A farm from above | Combine, tractor, trailer and truck models |
| --- | --- | --- |
| ![farm](docs/farm.png) | ![farm from above](docs/farm-overview.png) | ![vehicles](docs/vehicles.png) |

| Emptying the combine into a trailer, and tipping at the silo | Vehicle paths (`paths` in the console) |
| --- | --- |
| ![hauling](docs/hauling.png) | ![vehicle paths](docs/vehicle-paths.png) |

| Ripe wheat, rye, barley, oats and maize | The large tractor sowing with the 15 m seed drill |
| --- | --- |
| ![crops](docs/crops.png) | ![sowing](docs/sowing.png) |

| A combine towing its header to the field | The large combine emptying into a truck over its header |
| --- | --- |
| ![header](docs/header.png) | ![header unloading](docs/header-unloading.png) |

| Ploughs, stubble cultivators, disc harrows and seedbed cultivators |
| --- |
| ![implements](docs/implements.png) |

| Ploughing stubble, and preparing a seedbed with the wings open |
| --- |
| ![tillage](docs/tillage.png) |

| Fertilizer spreaders and field sprayers |
| --- |
| ![crop care machines](docs/crop-care.png) |

| Spreading granules, and spraying with the widest boom open |
| --- |
| ![spreading and spraying](docs/spraying.png) |

| A crop full of weeds | The same field days after it was sprayed |
| --- | --- |
| ![weeds](docs/weeds.png) | ![sprayed](docs/sprayed.png) |

| Baling | Collecting the bales | The hay shelter |
| --- | --- | --- |
| ![baling](docs/baling.png) | ![collecting](docs/collecting.png) | ![shelter](docs/hay-shelter.png) |

| Spring | Summer | Autumn | Winter |
| --- | --- | --- | --- |
| ![spring](docs/spring.png) | ![summer](docs/summer.png) | ![autumn](docs/autumn.png) | ![winter](docs/winter.png) |

| A plan | Under construction |
| --- | --- |
| ![plan](docs/plan.png) | ![construction](docs/construction.png) |

| A bridge on a public road | Buying the first plot | An auction |
| --- | --- | --- |
| ![bridge](docs/bridge.png) | ![land](docs/land.png) | ![auction](docs/auction.png) |

| Filling up at the silo | Selling at a market |
| --- | --- |
| ![filling](docs/filling.png) | ![selling](docs/selling.png) |

| Rain, a storm and snow | The weather report |
| --- | --- |
| ![weather](docs/weather.png) | ![weather report](docs/weather-report.png) |

| Watering with the tanker | A sprinkler, and what it reaches | A seed silo's card |
| --- | --- | --- |
| ![irrigation](docs/irrigation.png) | ![sprinkler](docs/sprinkler.png) | ![supplies](docs/supplies.png) |

| Contracts on offer | Harvesting a neighbour's field |
| --- | --- |
| ![contracts](docs/contracts.png) | ![contract harvest](docs/contract-harvest.png) |

| Mowing grass, and baling the hay |
| --- |
| ![grass](docs/grass.png) |

| Seed plant, grain mill, dairy, spinnery and butcher |
| --- |
| ![productions](docs/productions.png) |

| Feeding the cattle | Milk for the dairy | The manure spreader on its way to a field |
| --- | --- | --- |
| ![feeding](docs/feeding.png) | ![milk](docs/milk.png) | ![manure](docs/manure.png) |

- **The screen**: a farm ledger of paper sheets over the map. The bar at the top has the date, how fast time goes and your money. The dock at the bottom opens the rest: **Build** (**L**), **Fields**, **Machines**, **Land**, **Overlays**, **Contracts**, **Bank**, **Weather**, **Shop** (**V**) and **Plan**. The first eight open a panel above it, one at a time. The card of whatever is selected is on the left, and the plan and what is under construction are on the right.
- **Main menu**: **Continue**, once there is a saved farm, **New game**, **Load game** and **Settings**, over a slow turn around the land in June. **New game** lets you name the farm, choose the difficulty and change the land, or start at once on the one you saw. `?sandbox` in the address skips it.
- **Menu** (**Esc**, or the button in the top right): **Esc** first puts away, deselects or closes what is in hand, and opens the menu when nothing is left. The game stands still behind it.
  - **Graphics**: a **quality** (low, medium or high) that sets depth of field, how thick the grass is, how sharp shadows are, the resolution the world is drawn at and how far crops are drawn. Each can be set by itself too. Also the **interface size** (80% to 150%), **full screen** and the FPS counter (off to begin with).
  - **Audio**: how loud everything, the music, machines and the weather are, and whether the game is quiet while another window is in front.
  - **Controls**: how fast the view moves, turns and zooms, whether it moves at the edge of the screen, and which way the wheel zooms. Below that is every shortcut: click its key and press another, or **Esc** to leave it. Each can have two. A key that was in use moves over, and the shortcut that lost it is marked. **Esc**, **Enter**, **Backspace**, **Shift**, **Ctrl** and the mouse stay as they are.
  - **Gameplay**: the **difficulty** of this game (below), when the game pauses by itself (while the plan is open, when an auction is announced, when the bank has news), and whether land is measured in hectares or acres.
  - All of these but the difficulty and full screen are kept for the next visit.
  - **New map**: difficulty, size, preset, seed, trees, bushes and all the terrain sliders. Nothing changes until you press **Create map**, twice. This saves the farm you have, and starts a new game on the new land. Not while a plan is open.
  - **Saves**: below.
  - **Main menu** saves the farm and leaves it. Only when it can't be saved do you have to press it twice.
- **Saving**: there can be many farms, each with as many saves as you like. **Saves** in the menu keeps the farm under a name, and lists its saves; **Load game** in the main menu lists those of all farms. The game also saves by itself: every five minutes of play, when you go to another tab, and when you leave. It keeps the last three of those for each farm, and never replaces or removes one you named. A loaded farm waits, paused, where you were looking.
  - **Download** gives you a save as a file, and **Load a file** opens one, also on another computer. It is text, with each part of the game on a line of its own: `bun tools/save.ts farm.json` shows what is in it, also when it is damaged, and what differs between two of them.
  - They are kept in the browser: clearing its data for this site removes them. Until the game is finished, a new version may not open older saves. They stay in the list, say so, and can still be downloaded.
  - An auction you are at can't be saved, so saving waits until it is over. The sandbox doesn't save by itself.
- **Sound**: four songs play one after another in random order, never the same one twice in a row; browsers hold them back until your first click or key. Tractors and combines have an engine sound that loops while they drive, louder the closer the camera is and from the side they are on. It stops when they stand still or the game is paused. All of it rests while the tab is hidden.
- **Economy**: you start with €500,000, or as much as you chose, and no land in February of year 1. Buy a first piece of land, plan and build a farm, fill a seed silo, sow and harvest grain, store it in silos and sell it to markets. The bar at the top shows the date, the season and your money.
  - **Difficulty** is chosen for a new game, and can be changed at any time on the menu's **Gameplay** page. Pick a level, or set each rule by hand, which makes it **Custom**. All prices in this text are those of a normal game.

    | | Relaxed | Easy | Normal | Hard | Very hard |
    | --- | --- | --- | --- | --- | --- |
    | Starting money (new games only) | €1,000,000 | €750,000 | €500,000 | €350,000 | €250,000 |
    | What you are paid for goods, animals and contracts | 125% | 110% | 100% | 90% | 80% |
    | Machines and building | 80% | 90% | 100% | 110% | 125% |
    | Running costs: wages, supplies, water, soil samples, productions | 75% | 90% | 100% | 115% | 130% |
    | What the weather takes off crops | 50% | 75% | 100% | 125% | 150% |
    | Interest rates | 50% | 75% | 100% | 125% | 150% |
    | The bank takes back what isn't paid for | no | no | yes | yes | yes |

    A change counts from then on: loans you signed, plans you confirmed, machines on order and contracts keep their terms. Land costs the same at every level. Animals you buy cost as much more or less as you are paid for them. Switched on during a game, repossession gives a month's notice on loans that are three misses behind.
  - **Time**: a month lasts 15 minutes. **Space** pauses; the buttons, or the keys **1** to **4**, run it at 1×, 3×, 10× or 30×, for vehicles, crops, construction, deliveries and prices alike. It keeps running while you plan. On a farm too large for the computer time goes slower than the button says rather than the picture, and "Running at 20×" shows under the buttons how fast it really goes.
  - **Planning** (**L**, or any build shortcut): everything you build is drawn into a plan first, buildings as blue ghosts and the rest as blue outlines. The panel lists what each thing costs and how long it takes; take items out with **×**, or **Undo** the last one. **Confirm** pays for all of it and starts the work. It is refused, with the reason, when the plan costs more than your money and credit line or something in it no longer fits. Closing the plan keeps it for later.
  - **Earthworks**: the terrain tools shape the planned ground only. All strokes together are one job, at €4 for each m³ dug or filled compared with the ground as it is, so putting a hill back costs nothing.
  - **Construction**: jobs run side by side, but what stands on moved ground waits for the earthworks, and a road waits for the one it joins (not for a bridge it leads to). Ground moves gradually and buildings go up part by part. The **Under construction** list shows what is left; stopping a job pays back the share that isn't done. Pulling down something finished pays nothing, so **Delete** asks twice.
  - **Vehicles and implements** are bought in the shop (**V**), paid at once and delivered one to three months later, but not before the building they go in is finished. A bay is kept for each.
  - **Workers**: every tractor, combine and truck that is out needs somebody to drive it. You drive one yourself, for nothing; each worker is one more, and takes whatever machine has work until it is parked again. Implements, headers and trailers need nobody. While all are busy, fields and markets wait. The **Machines** panel lists the drivers, how many are free, and what they cost.
    - **Permanent** workers cost €2,400 a month and stay until you dismiss them, with a month's wage as notice. **Seasonal** ones cost €3,200 a month and stay for 3 months.
    - Workers live in a house, and are hired on its card. The **farmhouse** has 4 beds for either kind, the **workers' cabin** (€18,000, 1.5 months to build) 2 for seasonal workers. A house can't be deleted while somebody lives in it.
    - A **cabin hires by itself**: set how many workers it is to have for **Cultivating**, **Sowing**, **Crop care** and **Harvesting**. They come when there is such work, and stay another 3 months at the end of a term if there still is. Kinds of work that go on together add up, as far as there are beds. While they are there they help with everything.
    - Wages are paid on the 1st, for the time worked, and to those who leave. Hiring takes a month's wage at hand. Workers you can't pay bring their machine home and do nothing more until you can, and leave after a month.
    - A combine that stands still with a full tank **lends its driver** to the truck or tractor that empties it, and drives on when somebody is free again. That is how a farmer alone gets the harvest in, one machine at a time.
    - The sandbox needs no workers.
  - **Loans**: machines, land and building plans of €5,000 or more can be bought with **Buy with a loan…**, beside the usual button. Choose monthly, quarterly or yearly installments and one of four lengths: 1, 3, 5 or 7 years for machines, 5, 10, 15 or 20 for land and plans. Each shows its interest rate, its installments, how the first one splits into interest and repayment, and what you pay in all. The rate you sign for stays. Seed, fertilizer, herbicide and soil samples are paid at once.
  - **What you can borrow** goes by your net worth: money, land, machines (less each year), buildings, animals and everything in store, less what you owe. All your debt may be 40% to 65% of all you have, by your credit score. The same net worth gives a **credit line**: your money can go below zero by 5% to 15% of it, for anything you buy, and for wages and what a store buys by itself too. It shows in red, and costs interest every month.
  - **Credit score**, 300 to 850: installments paid on time raise it; missed ones and months that end below zero lower it. A lower score makes new loans and the credit line dearer and smaller. Installments aren't paid while your money is below zero: each month one is overdue counts as a miss, with a late fee, and it is paid as soon as your money allows. After three misses the bank lends no more until you catch up.
  - **Repossession**: a month after the third miss, the bank sells what that loan paid for, at 70% of its value, until the overdue installments are covered. The money pays the loan down, and anything over is yours. A building goes with the machines in it, and land with the buildings and fields on it. Workers who live there are given notice first. Relaxed and Easy leave this out, and it can be switched by itself under **Difficulty**.
  - **Bank** (in the dock) shows your net worth, what wages and productions cost a month, what contracts paid you this year, your score, what you can still borrow, and your loans, which can be paid off early. Stopping work or losing an order bought on a loan pays that loan down first.
  - **Markets** come with the map, beside its roads, and can't be removed; only in the sandbox can you place your own. Each has its own price for every grain, which drifts from month to month. It falls as you sell that grain there, by up to 40%, and recovers over the following months; the other grains' prices don't change.
  - **Selling**: click a market, pick a grain and enter an amount, or choose **Keep selling**. Idle trucks and trailers fill up under a silo's spout, drive to the market and tip, and you are paid as the grain goes in. Waiting combines come first. **Straw** and **hay** are sold the same way, by weight and in whole bales, for about €600 and €750 per 1,000 kg: a tractor takes a plain **bale trailer** to a hay shelter, where it is loaded, and to the market.
  - **Productions** (**Productions** in the build menu) make one good of another, worth more: a **grain mill** makes flour of wheat, rye or oats, a **dairy** cheese of milk, a **spinnery** cloth of wool, a **butcher** meat of pigs, and a **seed plant** seed of the grain you set on its card, at about half of what seed costs to buy.
    - Each works while it is switched on, has something to work up and has room for what comes of it. It is paid for by the time it works, and costs nothing while it stands still. Its card says what it is doing or why it isn't, what is in it, and what a month of work earns at usual prices. Without money it waits, and goes on when there is some.
    - Trucks and trailers bring what it needs from your stores whenever a quarter of the room for it is empty. Untick **Keep … supplied** to have nothing brought by itself, and press **Bring** to have it filled once. What a market is to buy a set amount of is left in the store; a market that is to **Keep selling** shares what there is with your productions.
    - What it makes waits in the building until you have a market buy it, which takes a **bale trailer** behind a tractor, or a **box semi-trailer** behind a semi-truck, for everything but seed. Seed is taken to a store for seed.
  - **Animals** (**Animals** in the build menu) live in a **cattle barn** (40, for milk), a **sheep barn** (60, for wool) or a **pigsty** (40, that raise a pig a month each). Buy them on the barn's card: they are there at once.
    - They want feed (hay for cattle and sheep, any grain for pigs), straw, and their manure gone. A **feed mixer wagon** and a **straw blower** bring feed and straw from your stores by themselves; untick **Keep … supplied** to stop that. Manure goes to a **manure store** within 80 m by itself, and piles up in the barn without one.
    - These machines come in three sizes: feed mixers of 5, 9 and 16 t, straw blowers of 2, 4 and 8 t, milk tankers of 5,000, 10,000 and 18,000 L, livestock trailers for 4, 10 or 18 cattle, and manure spreaders of 5,000, 10,000 and 18,000 L. Any tractor pulls the small and middle ones and every straw blower; the other large ones need the row-crop tractor or a larger one.
    - **Care**, 0% to 100%, follows how well they have it over a month: half of it is feed, a quarter straw and a quarter manure. The card says what is missing. Below 50% they give nothing, at 100% all they can, and from 80% on they breed while there is room. They never die.
    - A **milk tanker** behind a tractor, or a **milk semi-trailer** behind a semi-truck, takes milk to a dairy or a market, and a bale trailer or box semi-trailer the wool. **Send to market** puts animals in the pen, where a **livestock trailer** fetches them for the market that pays most; pigs go there when they are grown. **Sell at once** pays 70% of what they are usually worth, without a trailer.
    - One filling of each barn's feed and straw is kept in your stores: productions, sales at a market that is to **Keep selling** and the like leave it. An order to sell a set amount goes first.
    - Some cattle and sheep stand and walk on the grass beside and behind their barn, where there is room, and go in when it rains, storms, snows or freezes. They are in nobody's way.
    - In the sandbox animals cost nothing, need nothing and always give all they can.
  - All prices and times are in `src/economy/prices.ts`, but for what productions make and cost to run, which is in `src/production/recipes.ts`, and what animals need and give, which is in `src/animals/herds.ts`. Open the game with `?sandbox` in the address to build, buy and sow at once, for free.
- **Weather**: clear, cloudy, rain, storm, snow or hard frost, in spells of two to five days that suit the time of year. It follows from the map's seed and the date. Snow and frost come from December to March, storms mostly in autumn, and some summers are dry.
  - **The report** (**Weather** in the dock, or today's weather in the top bar) shows today and seven days ahead. The first three days are sure; after that it tells how likely rain is. It warns of what matters to your fields: rain before a harvest, frost on winter crops without snow, storms over tall crops, and drought, with what to do about it.
  - **Water in the soil**: rain fills it, and warmth and growing crops empty it. Sandy soil dries out soonest, clay stays wet longest. A field's card shows whether it is dry, good or wet. Neighbours' fields do without.
  - **What crops lose**: soil that is too dry or too wet, hard frost on winter crops that no snow covers, and storms on tall crops each take some of the yield for as long as they last. The card tells what has been lost to which. In a usual year that is 5 to 15%, in a dry one up to about 30%, and never more than half. It never kills a crop.
  - **Harvest** stops in rain, storm and snow: combines stand still in their lanes and go on by themselves when it is dry, and no others set out. Those on the road drive on, and a full tank is still emptied.
  - **Watering** makes up for rain that doesn't come. In a dry year it saves most of what drought takes from wheat, oats and maize, for more than it costs. In a usual year, and on barley and rye, it seldom pays.
    - **Water tanker** (8,000 L with a 12 m boom, €24,000; 16,000 L and 24 m, €48,000; 24,000 L and 36 m, €95,000): **Water the crop** on a field's card sends it. A pass gives 30 mm, 1 L for each m², so 8,000 L do 0.8 ha. The small one goes behind any tractor, the middle one needs the row-crop tractor or a larger one, and the large one the tracked tractor. It fills up at a water tank or a pump, by itself, as often as the field takes. A field is watered while its soil is less than 45% full and the crop still grows. Driving over the crop does it no harm.
    - **Water tank** (€12,000): holds 60,000 L and fills by itself, 10,000 L a day at €20 for each 1,000 L. **Water pump** (€22,000): free and without limit, but it has to stand within 20 m of a lake or river.
    - **Sprinkler** (€9,000): put it beside a field; the blue ring shows its reach of 60 m. It waters the part of your fields inside it with 10 mm a day for €40 a day, and only while it is switched on, a crop there is dry and there is neither rain nor frost. It needs no tanker, water tank or worker.
    - The sandbox needs no place to fill up and pays nothing for water. The numbers are in `src/fields/irrigation.ts` and `src/fields/sprinkling.ts`.
- **Countryside**: every map comes with roads, bridges, markets, and land divided into plots, all worked out from its seed, so a seed always gives the same map.
  - **Roads** join up the farmable land, main ones of asphalt and side ones of dirt. They are public: join your own roads to them, but they can't be changed or removed. Where one meets a river it crosses on a **bridge**.
  - **Land** (in the dock) outlines every plot in its owner's color. Click one for its size, soil and price. What nobody owns can be bought at that price at any time, about €1 for each m² of good, level ground. You can only build, draw fields, move earth, plant and lay roads on your own land; plots that touch count as one. Vehicles may drive anywhere. All dry ground can be bought but the roads, their verges and the markets. Mountains, steep land and lakesides come in larger plots that cost far less for their size, and some plots lie away from any road.
  - **Soil samples**: what the soil of your own land is like is not known until you have it sampled, from the card of the plot or of a field on it. One sample does for a whole plot, costs about €1,000 depending on its size, and has its results in a week. Until then the cards leave out the soil, how well crops suit it and what they would yield; a field across several plots needs a sample of each. Land that isn't yours still tells its average.
  - **Overlays** (in the dock) color your sampled land by its **soil types**, or by how well one of the six **crops** would do on each spot: the lighter, the more it gives, by the same reckoning as the harvest. The panel has a key to the colors and tells what is under the mouse. An overlay stays on when the panel is closed, so you can draw fields by it.
  - **Neighbours** own about half of the good land along the roads and grow grain on it. Each of their fields lies on a single plot, on ground that is dry and level enough, and follows the bank where there is a river. Their crops are sown, ripen and are cut with the seasons, but no machines are seen doing it. Now and then they offer some of that work to you. Click a field to see whose it is and what grows there.
  - **Auctions**: every few months a neighbour announces that a plot will be sold in a month. Choose **Attend** to be there: time stops, and neighbours bid against you until the auctioneer has called three times. You can bid up to what you have or can borrow, and choose how to pay once you win. What you win comes with its field and the crop on it. If you stay away, they settle it among themselves. Below the seller's lowest price, which isn't told, nothing is sold.
  - **Contracts** (in the dock) are work for others, for pay. Offers come once you own land, a few at a time and mostly from near your farm. The panel lists the **Offers**, those **Active** and those **Done**; click one to look at its field or market. The card of a field shows its contract too.
    - **Neighbours** want a ripe crop harvested, a field sown, stubble ploughed or cultivated, or a crop fertilized or sprayed against weeds. You use your own machines, and they supply the seed, fertilizer and herbicide. An offer names the machines it takes and how wide, and can only be accepted once you have them. Then start the work from the panel or the field's card.
    - **Pay** goes by the hectare and the kind of work, more for large machines and a little for the distance. It is well worth your workers' time, but less than a crop of your own.
    - **Harvested grain** is the neighbour's: your haulers bring it to the market the contract names, and it is never mixed with yours. You are paid for the work, once the field is cut.
    - **Markets** ask for an amount of one grain, at 10 to 25% over their price of the day. Your haulers bring it from your silos, before anything else you sell, and it doesn't lower the market's price.
    - **Time** runs from when you accept, with some room for wet days: rain stops combines here too. When it runs out, or you give the contract up, you are paid for the share that is done less 10%, and the neighbour does the rest.
    - What nobody takes the neighbours do themselves. There are no contracts in the sandbox, where nobody owns the land.
  - `?sandbox` has the roads and markets, but nobody owns the land and you can build anywhere.
- **Layered world generation**: each terrain feature has its own seeded Perlin noise layer, and every layer has sliders on the **New map** page of the menu:
  - **Land**: the broad shape. *Flatness* presses it toward open plains, which is what you want for farmland.
  - **Hills**: medium bumps and fine roughness.
  - **Mountains**: ridged peaks placed by their own mask noise. *Coverage* is the share of the map they take up, plus height, size and ridge sharpness.
  - **Lakes**: basins below the water line, with coverage, depth and size.
  - **Rivers**: winding channels with sloped valleys, with width, depth and meander size. They rise in the foothills.
  - **Coast**: how much the map edge sinks into the sea, from running off the edge to an island.
  - **Surfaces**: beach top, rock line and snow line.
- **Real scale**: one unit is one meter, for the land as well as the machines. The combine is 11 m long and the barn 8.5 m tall; plains lie about 12 m above the water, and mountains rise a few hundred meters.
- **Map size** of 1, 2, 4 (the default) or 8 km per side, plus a seed field and **presets** (Farmland, Balanced, Highlands, Lake district, Archipelago). The page also shows the share of land that is flat enough to farm and how much is water.
- Maps build in a **Web Worker**, so the view keeps running meanwhile.
- **FPS counter** (bottom left, switched on under **Graphics** in the menu): frames the engine ran per second, with average and worst frame time.
- **Height-based surfaces**: a custom Shallot material blends sand, grass, stone and snow by height. Noise breaks up the band edges, steep slopes show bare rock, and snow stays off cliffs.
- **Fields**: outline a field on the terrain and see what it is worth farming.
  - Press **F**, **Field** in the build menu or **Draw field** in the Fields panel, then left-click the ground to place corners. Click the first corner, double-click or press **Enter** to close it. **Backspace** removes the last corner; **Esc** cancels. Outlines that cross themselves and fields under 50 m² are refused.
  - **New ground** is broken with a tractor and a plough. A field costs nothing, but a plan with one in it can't be confirmed until you own a plough and a tractor that can pull it. Once confirmed (and once earthworks under it are done), the nearest free tractor fetches the plough, and the meadow becomes field where it has driven; while they are busy the field waits. With the 1.8 m plough a hectare takes two to three months, with the wider ones less. If you cancel it, **Plough** on the field's card orders it again. The sandbox makes fields at once.
  - Left-click a field (or pick it in the **Fields** list) to select it. The card on the left shows its size (area, surface area following the slope, perimeter), terrain (elevation, slope, farmable share, water, rock), simulated soil, once it is sampled (texture class, sand/silt/clay, pH, organic matter, moisture, drainage), a fertility score and warnings. Rename it in the card; **Delete** removes it.
  - Soil is simulated from the terrain plus its own seeded noise: sandier near beaches, clay in low basins, silt on floodplains, wetter near water. The same seed always gives the same soil.
  - Fields show as tilled brown soil with lighter furrow ridges, drawn by the terrain shader, and they follow the terrain when it is regenerated. A map holds hundreds of large fields: what they cost depends on the ground they cover and what is near the camera, not on their number.
  - **Crops**: the card of a bare field lists five grain crops and grass with their months, how well they suit its soil and the yield to expect. Good ground gives the amounts below, poor ground down to 40% of them.

    | | sow | harvest | yield per ha | price per 1,000 L | seed per ha | suits |
    | --- | --- | --- | --- | --- | --- | --- |
    | Winter wheat | Sep–Oct | Aug–Sep | 10,000 L | €1,500 | €900 | good loam |
    | Rye | Sep–Oct | Jul–Aug | 8,500 L | €1,250 | €600 | sandy, dry soil |
    | Barley | Mar–Apr | Jul–Aug | 9,000 L | €1,300 | €700 | light, alkaline soil |
    | Oats | Mar–Apr | Aug–Sep | 9,500 L | €1,050 | €500 | wet, acidic soil |
    | Maize | Apr–May | Oct–Nov | 12,000 L | €1,200 | €1,300 | loam on gentle slopes |
    | Grass | Mar–Apr or Aug–Sep | cut May–Sep | 4,000 kg of hay a cut | €750 per 1,000 kg | €500 | moist, fertile soil |
  - **Grass** is sown once and stays: it grows again after each cut, year after year, but not in winter.
    - It is ready about seven weeks of growing after a cut, so up to three times between May and September. A cut gives 80% of the amount above as soon as it is ready and all of it some days later. Left much longer it is old, and gives down to 75%, but it is never lost.
    - **Mow** on the field's card has the nearest idle tractor fetch a mower, which leaves the grass in rows, one for every two of its lanes. **Bale hay** has them baled and brought in like straw (see below); until then the grass can't be cut again. Mowing doesn't start while it rains or snows, and mowers in their lanes wait until it is dry.
    - Each cut can be fertilized anew, until the grass is ready. Mowing takes half of the weeds, and weather losses start again from nothing.
    - **Plough up the grass** ends it, so that another crop can be sown.

  - **Rotations**: give a field a rotation and it runs itself. When the next crop's sowing months come and there is seed for it in store, a tractor sows it; as soon as it is ripe, a combine sets off, and then a tractor to work the stubble. A field without one is worked by hand, as below.
    - Rotations are made on the **Rotations** page of the Fields panel, from up to eight crops and fallow years, and have a name. Many fields can share one, and changing it changes them all.
    - Give fields a rotation in their card, or tick any number of them in the **Fields** list, choose one and press **Assign**.
    - A bare field begins with the crop that can be sown soonest, and one with a crop from the rotation on it with what comes after that. The card shows the steps: click another to make it the next, or **Skip this crop**.
    - Without seed, machines or a free worker a field keeps trying while the sowing months last. A crop that can't be sown in time is left out, and the rotation goes on. The list has a red stamp on fields that need you: "No seed drill", "No wheat seed", "Can't store maize".
    - Ripe fields that spoil first are cut first, then those nearest a free combine. Machines that no field waits for help on fields being worked, where the most is left first, if that saves at least a minute; one tractor stays free for a grain trailer while there is a harvest.
    - **Bale straw after each harvest** is a choice for each rotation, off to begin with. The straw is then baled and brought in before the soil is worked. When there is no baler, self-loading trailer or shelter, or too little time left to sow, it is left out, and the field's card says so.
    - After a harvest the stubble is worked at once, with the tool that adds most to the next crop and still leaves time to sow it, and then made a seedbed if you have the tool and there is time. A field in stubble with nothing to work it stops there, with the stamp "No soil tool".
    - **Grass** in a rotation is mown whenever it is ready, and its hay is always baled. It stays for one season, and is then ploughed up for the crop that comes next. Where grass follows grass, or is all there is in the rotation, the same grass stays for good. Fields say "No mower" or "No baler" when one is missing.
    - **Water dry crops**, off to begin with, sends a water tanker out whenever the soil is dry and it doesn't rain, unless sprinklers do half of the field already. The field gets a red stamp when there is no tanker or no water.
    - **Fertilize crops** and **Spray weeds**, on for each rotation, have its crops looked after with the machines you have: liquid fertilizer if you own a sprayer and have some, granules if not, and herbicide once weeds cover an eighth of the ground. If you own a manure spreader and have enough manure in store for the whole field, that goes on first, before the soil is worked. This only takes machines and workers that sowing, soil work and the harvest don't need, and a field gets no red stamp for it unless the machine runs dry on the way. When there is nothing in store for it, the field's card says so.
  - **Working the soil**: a harvest leaves stubble, and nothing can be sown in it until a plough, a stubble cultivator or a disc harrow has been over it. The field's card has a button for each kind you have. New ground takes a plough. Fields a crop was cleared off or lost on are ready to be sown.

    | | works | next crop's yield | speed at work |
    | --- | --- | --- | --- |
    | Plough | stubble and new ground | +10% | 14 km/h, in narrow lanes |
    | Stubble cultivator | stubble | +5% | 22 km/h |
    | Disc harrow | stubble | +3% | 22 km/h |
    | Seedbed cultivator | soil that is worked | +5% more | 22 km/h |

    The nearest idle tractor fetches the widest free tool of the kind that it can pull, and goes straight on to the next field that waits for one. A tool with wings opens them where the first lane begins and folds them before it leaves the field. While all are busy the field waits: **Cancel** takes it out of the queue. The sandbox can sow in stubble, and works the soil at once where there is no machine for it. The numbers are `TILLAGE_GAIN` in `src/vehicles/categories.ts`.
  - **Baling straw**: a combine leaves its straw in rows, about 4 t from a good hectare; only maize leaves none worth baling. **Bale straw** on the field's card has the nearest idle tractor fetch a baler and follow the combine's rows, dropping a bale whenever it has the straw for one. Straw too little for a bale stays in the baler for the next field. Baling is up to you: working the soil turns the straw under, which costs nothing.

    | | pickup | bales (h × w × l) | speed at work | needs |
    | --- | --- | --- | --- | --- |
    | Small baler | 1.8 m | 0.36 × 0.46 × 1.2 m, 26 kg | 9 km/h | 45 hp |
    | Medium baler | 1.83 m | 0.8 × 0.8 × 2.4 m, 250 kg | 13 km/h | 120 hp |
    | Large baler | 2.35 m | 0.7 × 0.8 × 2.4 m, 300 kg | 18 km/h | 200 hp |

    Then a tractor with a **self-loading bale trailer** comes for the bales by itself, lifts each onto its bed with the arm at its side, and takes them to the nearest hay shelter with room. Nothing can be done on the field until they are off it; the card says what is missing, and **Clear bales**, pressed twice, throws them away.
  - **What grew before** counts on every field: a crop that follows itself gives 15% less, and one sown after the field has lain bare for 11 months gives 25% more. The numbers are in `src/fields/rotation.ts`.
  - **Sowing**: **Sow** has the nearest idle tractor fetch the widest free seed drill it can pull (buy both in the shop), fill it at a seed silo and sow the field (see **Supplies**). The button says how much seed that takes. The 8 m and 15 m drills fold for the road: the tractor stops at the edge of the field while the wings swing out, and again before it leaves. All of them are lowered in the lanes and raised to turn. While all are busy the field waits its turn: **Cancel sowing** takes it out of the queue, and so does a season that ends first. A tractor on its way back with the drill goes straight on to a field that waits. The crop comes up where the drill has driven, on dry, gentle ground: not in water, on beaches, rock and steep banks. Work started in time may finish late. A tractor with the 4 m drill sows about 3 ha in the two months a crop allows; the wider drills sow more.
  - **Growing**: crops sprout, grow, turn and ripen with the calendar; winter crops stay short until spring. After its harvest months a crop loses its yield over two months, and is then lost. What a combine has started on loses nothing more. **Plough under**, pressed twice, clears a crop.
  - **Fertilizing and spraying**: a growing crop can be given more on its field's card, for which you need a machine from the shop. The machine fills up at a fertilizer silo or a liquid tank first (see **Supplies**), and it works once the machine has been over all of the field.

    | | machine | when | effect | price for a hectare |
    | --- | --- | --- | --- | --- |
    | Solid fertilizer | spreader | on worked soil before sowing, or on a crop until it is half as tall as it gets | +15% yield | €400 |
    | Manure | manure spreader | on stubble or worked soil, before sowing | +20% yield | comes from your animals |
    | Liquid fertilizer | sprayer | from sprouting until the crop turns | +20% yield | €550 |
    | Herbicide | sprayer | the same, once weeds are up | no more weeds | €250 |

    A crop is fertilized once, with one of the three, and the next one starts without. The nearest free machine goes, one to a field, and unfolds its boom at the edge. While all are busy the field waits; **Cancel treatment** takes it out of the queue, and so does a season that ends first. Driving over a crop does it no harm. The sandbox asks for no supplies and no season, and does it at once where there is no machine. The numbers are in `src/fields/treatment.ts`.
  - **Supplies**: seed, fertilizer and herbicide are kept in stores, and drills, spreaders and sprayers have a tank that they fill there. Some of it has to be in store to begin; the field's card says when it only covers part of the field. A machine that runs out in the field drives off to fill up and goes on where it stopped, and waits when there is nothing left.

    | Store | keeps | room | uses per ha |
    | --- | --- | --- | --- |
    | Seed silo | seed of every crop, kept apart, sharing the room | 10,000 L | 200 L |
    | Fertilizer silo | solid fertilizer | 20,000 L | 400 L |
    | Liquid tank | liquid fertilizer or herbicide, as set on its card | 15,000 L | 250 L or 200 L |

    Click a store to buy: pick what, enter how much or press **Fill up**, and **Buy**. It is in stock and paid at once, at a price that stays the same. **Buy automatically when low**, off to begin with and set for each good, buys another fifth of the store's room whenever less than a tenth of it is left, if there is money. A liquid tank can only be set to the other liquid while it is empty. A machine takes along what the field needs. What is left in it of another crop's seed, or of the other liquid, it puts back in a store before it takes on something else; if none has room it is paid back. The sandbox needs no stores. The numbers are in `src/structures/supplies.ts`, `src/economy/supplies.ts` and `src/goods.ts`.
  - **Weeds** come up with every crop on your fields, in patches, and flower yellow over it. What they take adds up the longer they stand, to at most a fifth of the yield, so spraying early saves the most; sprayed ones wither within days and stay away until the harvest. Ploughing keeps most of them down, other tools and a seedbed some, and the same crop twice in a row brings more. The field's card says how much of the ground they cover and what they have cost so far. The numbers are in `src/fields/weeds.ts`.
  - **Harvesting**: when a crop is ripe, **Harvest with combine** sends an idle combine from the nearest barn or parking space (buy one first). A combine on its way home goes straight on to the next field, with its header if it tows one. It leaves its bay, follows the roads to the point on the field's edge nearest to it, drives back and forth in lanes parallel to the field's longest edge, then drives home and reverses into its bay. The crop it drives over is cut, leaving pale stubble. The two larger combines tow their header behind them on a wagon: they leave that beside the field near their first lane, drive round to its side, take the header onto the feeder, and after the last lane lay it back, hitch the wagon on and tow it home. The card shows "driving to the field", "taking its header off the wagon", the share harvested, "putting its header on the wagon", and "returning". Ploughing the crop under, deleting the field or regenerating the terrain sends the combine home, with its header back on the wagon.
  - **More machines on a field**: while a field is being sown or harvested, **Send another tractor and drill** or **Send another combine** on its card has the nearest free one join in, as many times as you have machines. The busiest machine gives up the last of its lanes, so that both are done at about the same time; a wider or faster one gets more. The one that is there drives on as it was. The card shows how many are at work, and why no more can join. One that is done goes home, and can be sent again. On a rotation this happens by itself.
- **Build menu** (**Build** in the dock): tabs for **Ground**, **Roads**, **Parking**, **Buildings**, **Fences**, **Plants** and **Terrain** (and **Markets** in the sandbox), each with its tools. Shortcuts open the right tab: **F** field, **X** clear plants, and **B** the vehicle barn and parking spaces, **P** ground areas, **G** roads, **H** hedges and fences, **N** plants and **T** terrain tools, where pressing again takes the next of the kind. Choosing the active tool again, or **Esc**, puts it away. With no tool, left-click selects a building, a gate, hedge or fence, a road, a field or a ground area, in that order; **Delete**, pressed twice, removes the selection. The hint line shows what the thing you are drawing will cost. Shortcuts rest while you type in a text box.
- **Ground areas** (**P**): asphalt, gravel, dirt and mown grass (grass without the blades), outlined like a field, from 4 m². Corners snap to those of nearby areas and fields. A newer area covers an older one, and fields and roads are drawn on top, so a yard can be outlined loosely up to them. Click an area to rename it, plan another surface or delete it.
- **Hauling grain**: what is cut collects in the combine's tank (9,000 L, and 15,000 or 20,000 L in the larger ones). A combine stops when the tank is full (from 80% if a hauler is free and it can be reached without crossing a standing crop), and at the end of its last lane. The nearest idle hauler then comes by itself: a grain truck, or a tractor or semi-truck that first fetches a grain trailer. It pulls up under the unloading auger, takes the load along the roads to the nearest grain silo with room, reverses to the grate in front of it, tips, and goes to the next waiting combine or home.
  - Trailers and tractors belong to nobody in particular: the nearest idle tractor takes the nearest free trailer it can pull, and brings it back when there is nothing more to haul. The trailer holds about 12,000 L and the truck about 17,000 L.
  - **Semi-trucks** carry nothing themselves: they pull **semi-trailers**, which rest on a plate behind the cab, and nothing else does. Tractors keep to the farm trailers. The small semi-truck pulls every semi-trailer but the long grain one, the large one all of them.

    | Semi-trailer | Takes | Holds |
    |---|---|---|
    | Short grain | grain and other loose goods | about 26,000 L |
    | Long grain, for the large semi-truck alone | the same | about 40,000 L |
    | Milk | milk | 24,000 L |
    | Box | goods on pallets: flour, cheese, cloth, meat and wool | 22,000 kg |

  - A market that is to **Keep selling** a grain is brought it once there is half a load in a silo, which is more for a larger trailer. An order for a set amount is brought however little it is.
  - A silo holds 300,000 L of one grain: the first that arrives, until it is empty again. Click it to see what is in it. Haulers never mix grains either, so each grain you grow needs a silo, or a compartment of a flat grain storage; the field's card says when one is missing. One vehicle uses the grate at a time, others wait beside it. Leave about 40 m clear in front of a silo, barn or parking space: a trailer needs a straight run to reverse in.
  - A **flat grain storage** is a hall of 500,000 L in one to four compartments of the same size, each for one grain: two of 250,000 L, or four of 125,000 L. Its card (click it) divides it, for free, as long as the grain in it fits and nothing is at work there. A compartment takes **any grain**, the first that arrives until it is empty again, or only the one you choose. Trucks and trailers back up to their grain's compartment and tip straight onto the floor, at several compartments at once.
  - Grain goes in by itself but takes a **loader** to get out: a **wheel loader** (4,000 L in its bucket), or a row-crop tractor bought **with front loader** (2,000 L), which still does all that other tractors do. Trucks and trailers that come for grain stand at either end of the hall, and the loader fills them one after the other.
    - Kept in the hall's own **parking space**, the loader is worked by the driver of the truck that came, so it takes no extra worker. That truck can't leave until somebody else is free to drive it, or the loader has loaded all that stand there and is back in its space.
    - Kept anywhere else, it drives over with a worker of its own. Alone on the farm, keep it in the hall.
  - Without a silo, haulers bring their load home and deliver it once there is one. Without a hauler, a small field is still finished and the grain stays in the combine, but a combine whose tank fills up in the field waits there until you buy one; the field's card says what is missing.
- **Hay shelter**: holds up to 60 t of straw and hay in three bays, each for bales of one size of one of them until it is empty. Click it to see what is in it. Like a silo it needs about 40 m clear in front for a trailer to reverse in.
- **Combine headers**: the medium combine takes headers up to 10.5 m, the large one up to 13 m. The grain header cuts 9.3 m and fits both, the draper header cuts 12.2 m and fits only the large one. A header comes with its wagon, and never goes along a road on the front of a combine. The small combine keeps the header it has.
  - They are kept in a **Combine parking** (13 × 27 m, open) or a **Combine barn** (the same with a roof), with about 40 m clear in front. Each has two bays, for one combine with its own header behind it, and is as long as the longest of those pairs. A combine works with the header in its bay and no other; the field's card says when it has none, and the shop doesn't sell a header for a bay whose combine can't take it.
  - The wagon stands just outside the field if there is room, clear of roads, buildings, water and other wagons; otherwise on the field. A combine can go straight on to another field once it has the wagon on again.
- **Vehicle paths** (`paths` in the console): shows where every vehicle is going, for debugging. Each has its own color: a line along the way it has left, a post at each waypoint with its number and what it is for ("Leave the dirt road", "Go round Grain silo 2", "Stop under the unloading auger"), and a taller post at the one it is driving to. Reversing is red. The list on the left gives every waypoint with the meters left to it. Labels that would overlap are left out, the sooner ones staying; zoom in to see them all.
- **Console** (the key left of **1**, `½` or `` ` ``, or **F2**): opens over the top of the window for debugging and cheats; the same key or **Esc** closes it. **↑/↓** bring back earlier lines and **Tab** completes a command. On/off commands flip when you say neither.

  | command | what it does |
  | --- | --- |
  | `help [command]` | lists the commands, or tells about one |
  | `clear` | empties the console |
  | `paths [on\|off]` | vehicle paths and waypoints |
  | `dof [on\|off]` | depth of field |
  | `fps [on\|off]` | the FPS counter |
  | `newmap [seed]` | builds a new map; not while planning |
  | `money <amount>` | adds money, or takes it away when negative |
  | `score <number>` | sets your credit score, 300 to 850 |
  | `pause [on\|off]` | pauses the game |
  | `speed <1\|3\|10\|30>` | how fast time goes |
  | `roads [on\|off]` | the road network that route finding uses: a color for each network that is joined up, white posts at junctions, red at dead ends |
  | `bounds [on\|off]` | building footprints (white), what vehicles keep clear of (red), the corners they round (yellow) and yards (blue) |
  | `vehicles` | every vehicle's job, speed, fuel, load and place |
  | `where` | the ground under the mouse, or in the middle of the view: place, height, slope, soil and what is there |
  | `stats` | counts what is on the map |
  | `auction` | has a neighbour put land up for auction, in three days |
  | `contracts` | has neighbours and markets offer all the work they have now |
  | `skip <months>` | goes ahead in time, about a second and a half a month; everything still happens on the way |
  | `step [ticks]` | pauses, and lets a tick pass, a tenth of a second, or some |
  | `weather [kind] [days]` | sets the weather from today on, or for some days: `clear`, `cloudy`, `rain`, `storm`, `snow` or `frost`; `auto` goes back to the map's own, `off` does without any; alone it tells today's |
  | `ripen [crop]` | makes the selected field's crop ripe, or puts a ripe one there |
  | `weeds <0-100>` | puts so many weeds in the crop on the selected field, in percent of the ground |
  | `fill [crop]` | fills the selected grain silo, or all compartments of a flat grain storage; a hay shelter takes `small`, `medium` or `large` bales, of hay with `hay` after it, a seed silo the crop's seed, a fertilizer silo or liquid tank what it keeps, a mill, dairy or the like what it works up, a barn its feed and straw, and a manure store manure |
  | `goto <x> <z>` | looks at a place, given as `where` tells it |

- **Farm buildings**: farmhouse, workers' cabin, shed, greenhouse, grain silo, flat grain storage, hay shelter, slurry tank, seed silo, fertilizer silo and liquid tank. They are placed and turned like the vehicle barn. Workers live in the farmhouse and the cabin, the grain silo and the flat grain storage store grain, the hay shelter bales and the last three what goes on the fields (see above); the others are scenery only.
- **Hedges and fences** (**H**): hedge, wooden fence and wire fence, drawn as a line of points; double-click or **Enter** finishes, **Backspace** undoes a point. Points snap to the ends of other hedges and fences and to the corners of fields and areas. They follow the ground, and leave a gap where a road or a building crosses. With the **Gate** tool, click a hedge or fence to put a gate in it; delete the gate to close the gap.
- **Planting** (**N**): oak, birch, spruce, bush and flowering bush, one per click, each turned and sized at random. They can stand on ground areas, but not in water or on fields, roads and buildings. **Clear plants** (**X**) is a brush that removes trees and bushes, wild or planted, and keeps the wild ones from growing back until you choose **Restore natural plants** or start a new map.
- Decorations last for the session, like fields and roads, and vehicles don't steer around them, except buildings: off the roads they go round those.
- **Vehicle barn**: an open-front machine shed with four bays. A green ghost follows the cursor; **Ctrl+wheel** turns it smoothly and **R** / **Shift+R** by 15°, and left-click places it. The ghost turns red, with the reason in the hint, over water, on ground more than 1.5 m out of level, or over a field, a road or another building. Click a barn to open its card: rename it, see what is parked in each bay (click a vehicle for its stats), and choose what each bay is for. Deleting a barn removes what is kept in it, and is refused while any of it is out working.
- **Soil tools**: ploughs with four, six and twelve furrows, stubble cultivators of 3.5, 6 and 9 m, disc harrows of 3.5, 6 and 12 m, and seedbed cultivators of 4, 8 and 12 m. They work the soil between a harvest and the next sowing (see **Working the soil**). The wide ones stand folded and open on the field. A tractor has to manage their full working width to pull them: the 12 m ones need the tracked tractor.
- **Spreaders and sprayers**: fertilizer spreaders that throw 12, 24 and 36 m wide, field sprayers with booms of 12 and 24 m, and self-propelled sprayers with booms of 24, 36 and 48 m (see **Fertilizing and spraying**). Both small ones and the 24 m spreader hang on the tractor; the 36 m spreader and the 24 m sprayer are towed. The self-propelled ones drive on tall wheels of their own and need no tractor. The loaded 36 m spreader needs the row-crop tractor or the tracked one.
- **Mowers**: disc mowers that cut 2.1, 3.1 and 8.7 m wide (see **Grass**). The small one hangs on the tractor; the large one is three mowers in one, whose wings stand up on the road, and needs the row-crop tractor or a larger one.
- **Grain trailers**: for 6, 10 and 18 t of grain. The large one, on three axles, needs the row-crop tractor or a larger one.
- **Parking spaces** (**B** steps through them): room for one machine each, open or under a roof. The small one (7 × 8 m) takes tractors and the smaller implements; the large one (7.5 × 14 m) takes everything but headers and the two larger combines, which have a combine parking or barn (see combine headers). The tracked tractor and the self-propelled sprayers are too tall for the small roof. Next to another space the ghost jumps into line with it, so they make rows, and the tool stays in hand until **Esc**.
- **What a space is for**: every space and barn bay has a filter on its card, from **Anything** over **Vehicles** or **Implements** to single kinds, in any mix. What is too big for it is greyed out. A machine that no longer fits the filter drives to the nearest free space that takes it, an implement behind a tractor, a larger combine with its header in tow; with nowhere to go it stays, and the card says so.
- **Shop** (**V**, the button at the top, or **Buy** on an empty space's card): three sizes of combine (the two larger with separate headers) and of tractor, three sizes of nearly everything else, a grain truck, two semi-trucks with four semi-trailers, a wheel loader, and more. The row-crop tractor comes **with front loader** if you tick that. It opens on its categories, one for each kind of machine, with a picture of the first of them; a click on one lists its machines, each with a turning picture and its stats. **‹** or **Esc** goes back to the categories. Opened for a space, it dims the categories of which nothing may be kept there, and goes straight to the machines if only one is left. Pick the space it is kept in, which is outlined on the map, or leave it at **Any matching space**: then it is drawn from the free ones with the narrowest filter that lets it in, so spaces for tractors fill before spaces for anything.
- **Vehicle stats**: click a vehicle, on the map or in the card of where it is kept, for its card: what it is doing, its speed and fuel as they change, its driving values and size, and the values of its kind (a combine's cutting width and grain tank, for example). **Esc** closes it.
- **Roads and paths**: four types, drawn into the terrain shader. Dirt path (3 m, 55% of a vehicle's top speed), dirt road (6 m, 70%, with wheel ruts), asphalt path (3 m, 80%) and asphalt road (7 m, 100%, with edge lines). Off-road driving is 45%. While drawing, the road's full outline follows the cursor (green where it will join a road, red where it can't be built). Left-click to add points; double-click or **Enter** ends the road and keeps the tool for the next one, **Backspace** undoes a point and **Esc** drops the draft. Points join a nearby road end or road, and crossings become junctions. Click a road to see its outline, length, width and speed, and to delete it. Crops don't grow on roads.
- **Bridges**: draw a road from one bank to the other and the part over the water becomes a bridge, for any road type. It is a separate line in the plan, and dear and slow next to road: 50 m costs €30,000 for a dirt path up to €80,000 for an asphalt road, and takes 4 months. The road on both sides can be finished long before it. **Undo** takes back the road and its bridges together.
  - A bridge is straight, at most 100 m long, and needs dry ground at about the same height at both ends. On a steep bank it starts at the top.
  - Both ends must be on your land or beside a public road. The water between may be nobody's, but not a neighbour's or land for sale.
  - Roads join a bridge only at its ends. Click it to see its length or delete it.
- **Curved roads**: with a road tool out, the **Shape** row (or **C**) sets how the next stretch is drawn, and one road can mix them:
  - *Straight*: a straight line to each point.
  - *Curved*: click where the road bends, then where it ends. The bend snaps in line with the road so far (green guide), so the curve flows on from it. A double-click ends the road there, straight.
  - *Smooth*: each click adds an arc that flows on from the stretch before, or from the end of the road you started at.

  Curves tighter than the road is wide are refused (red). Vehicles slow down for tight curves.
- **Route finding**: vehicles keep to the roads. They drive to the nearest road, follow the network (Dijkstra, by travel time with each stretch driven at its surface's speed), and leave it where it comes closest to where they are going; off-road driving costs 20 times as much, so a road is skipped only for an absurd detour, and with no road within 500 m they drive straight. A combine sent to harvest enters the field where the road comes closest to it, and comes home the same way in reverse. Code that adds a waypoint says what it is for in `Waypoint.why`, which the vehicle paths view shows.
- **Terrain tools** (**T**, or the build menu): hold the left button over the ground to shape it under a round brush. A ring shows the brush; **[** / **]** or the **Size** slider resize it (at least three heightmap cells: 3 m on a 1 km map, 12 m on a 4 km one), and **Strength** sets how fast it works.
  - **Flatten** levels the ground to the height where you pressed, across the brush's core; dragging extends the level pad.
  - **Raise / lower** lifts the ground in a rounded hill; hold **Shift** as well to dig it down.
  - **Smooth** wears down bumps and steps.
  - Every brush fades out toward its rim, and flatten and raise also smooth the rim, so edits blend into the ground around them without ridges or steps. Flatten blends each point by the strongest brush weight it has had in the stroke, so holding longer never turns the rim into a cliff.
  - Edits live in a **deformation layer** on top of the generated heightmap: the ground is base + edits. A new map with the same seed and size keeps them on the new base; another seed or size clears them, and **Reset planned earthworks** takes the strokes that aren't paid for yet out of the plan. Ground lowered below the water line floods.
  - Buildings and plants show on the planned ground while you work on it. As the work is carried out, buildings and their parked vehicles settle onto the ground; when it is done, crops are gone from ground that no longer suits them, and field and terrain statistics update.
- **Seasons**: the land follows the calendar. New leaves and grass are light green in spring; leaves turn yellow and orange in autumn and fall; grass is dull over winter. Snow comes in December, lies through January and February and melts in patches in March, thinner on roads and yards. It only changes the look: driving and growing don't mind it.
- **Vegetation**: trees, bushes and grass, swaying in the wind, with a slider each in the menu: grass under **Graphics**, trees and bushes under **New map** (0 turns a kind off).
  - Forests come from their own seeded noise mask: oak and birch in the lowlands, spruce toward the rock line, with a few lone trees in the open. Bushes, some in flower, grow along forest edges and near water. Nothing grows on beaches, above the rock line or on steep ground.
  - They make way for what you build: fields, roads and buildings clear the plants on them (and a margin around, including the yard in front of a barn), and the plants grow back when you delete it. Vehicles driving off-road don't avoid trees.
  - They follow the terrain tools: plants and grass ride the ground while you shape it. When the stroke ends, plants left under water, on sand or on banks that are too steep are removed, and land raised out of the water grows its own.
  - Grass is drawn around the camera and thins out with distance, so its cost doesn't depend on the map size. Distant forests are drawn with fewer, larger and simpler trees for the same reason, and bushes stop at about 700 m.
- **Vehicles**: every machine is a `Vehicle`, with standard values for top speed, working speed, acceleration, braking, turn speed, size and fuel. It drives a list of waypoints, slowing for corners and for its stop, and slows to working speed on working stretches. Category classes extend it with their own standards:
  - `Implement`: what a tractor or semi-truck tows, with a drawbar and axle but no engine; couple it with `tractor.couple(implement)`. Its `coupling` is a `drawbar`, for tractors, or a `plate`, for semi-trucks. A `mounted` one hangs rigidly on the tractor instead, which lifts it. `Trailer` adds a load space and tipping bed. `FieldTool` is what works a field: it is let down in the lanes and has wings it folds (`unfold`, set by the job); `Drill` adds a sowing width to it, and `Tillage` (`Plough`, `Cultivator`, `DiscHarrow`, `SeedbedCultivator`) a working width, `Mower` a cutting width, and `Baler` a pickup, a chamber and the size of its bales. `BaleTrailer` carries bales on a flat bed, and `BoxTrailer` goods on pallets. `Header` is what goes on the front of a combine, and sits rigidly on the feeder; off that it lies on its own `HeaderWagon`, which the combine tows by its `pin` (`hitchFor` says where what goes on).
  - `Carrier`: what takes an implement along, with a `hitch` and the coupling. `Harvester` and `Puller` extend it, and `Tractor` and `SemiTruck` extend `Puller`, which fetches trailers and brings them back; `canTow` says which implements each takes.
  - `Harvester`: harvest width, grain tank, unload rate (and a header part as wide as the cut). With a `maxHeaderWidth` its header comes off: it then cuts as wide as the one that is on (`cutWidth`), and raises it on the `Feeder` to drive.
  - `Tractor`: engine power, tow capacity, widest implement. A baler also takes a minimum of power (`powerNeeded`).
  - `SemiTruck`: engine power and tow capacity.
  - `Truck`: cargo mass and volume, unload rate.

  Vehicles are drawn from a glTF/GLB model when they name one (`asset`, a path under `public/`, and `modelScale`), else as boxes. The model's frame is the vehicle's: x left, y up from the ground, z forward. Its nodes are posed every frame: nodes named `Wheel…` roll with the distance driven and the steered axle (`steering`: front, or rear on combines) turns into corners. The body pitches and rolls with the ground. The combine (`public/models/combine.glb`, at 1.5× scale with a 5 m header) also turns its `Reel` and `Header_Auger` while cutting, and swings its `Unloading_Auger` out to the left while `unloading` is set. The larger combines (`combine-medium.glb`, `combine-large.glb`, in meters) have a `Feeder` hinged under the cab, with an empty `Coupling` where a header's `Hitch` goes; the `Reel` and `Header_Auger` are in the header's own model. Wheels named `Wheel…_Drive` turn a track by `sprocketRadius`, and the tracked tractor steers by turning its `Frame_Front`. A category or model animates other parts by overriding `nodeMotion`.

  The tractor, truck and trailer models are in meters. The truck and trailer have a `Bed` hinged at the rear and a `Tailgate` hinged at the top of the bed: turn `Bed` by a negative angle about x to tip it, and `Tailgate` by a positive one to let it hang open. The tractor and trailer each have an empty `Hitch` node where they couple. `TippingBed` turns the bed and tailgate, and `Implement.follow` keeps the trailer's `Hitch` on the tractor's as it rolls after it. The `Hitch` of a semi-truck is on its plate, and a semi-trailer's under its front; its `Legs` are up while it is coupled. A loader's `Loader_Arm` rises when turned by a negative angle about x, and its `Bucket` tips by a positive one.

  A vehicle with an `engineSound` (a loop under `public/`) is heard while it drives. Tractors and combines have one.

  A model extends a category and overrides only what differs. To add one, write a class in `src/vehicles/models.ts` and add it to `VEHICLE_MODELS`:

  ```ts
  export class WideCombine extends Harvester {
    readonly model = "Wide combine";
    harvestWidth = 9;
    grainTankCapacity = 12000;
  }
  ```
- **RTS camera**: pan with WASD, the arrow keys or the screen edges; right-drag to drag the map; rotate with Q/E or middle-drag; zoom with the wheel or +/−.
- **Depth of field**: the point the camera looks at stays sharp, while the distance and the foreground blur. It is strongest within 25 m and fades out by 160 m, so the overview stays readable. **Graphics** in the menu switches it on or off and sets its strength. While it shows, the scene but for the grass is drawn once more for depth; switched off or zoomed out, it costs nothing.

```bash
bun install
bun run dev      # open the printed URL in a WebGPU browser (recent Chrome/Edge, Safari 26+, Firefox 141+)
```

## layout

The rules and the drawing are apart. `SimPlugin` (`src/sim/`) is the game's rules and all they keep, as plain data, and runs without a graphics device. `ViewPlugin` (`src/view/`) draws a copy of that data, and has the keys and mouse. `GamePlugin` is the two together. In each folder, `index.ts` and most files are rules, `view.ts` (or `…-view.ts`) draws them, and `input.ts` has their keys and clicks. `src/sim/imports.test.ts` fails when a rule imports what draws.

The rules run in a world of their own, on a thread of their own (`src/protocol/worker.ts`), so that a busy farm doesn't hold up the picture. Where that can't be, and with `?onethread` in the address, they share the thread of the page, as in the checks. The page and the picture have things done with `send(world, { type: "payOff", loan: 3 })`, answered with why it can't be or `null`, and ask what a panel shows with `look(world, "bank")`: plain data, copied, `null` when there is nothing, and `undefined` for the frame or two until it is known: leave what is shown as it is then. Something that looks only once awaits `ask`, which answers after all that was sent before. A `send` is answered once the page's copy has what it changed. One that a brush sends in every frame is listed in `STREAMED` (`src/protocol/messages.ts`), or the rules fall behind. What is large and seldom changes, as the map of who owns what, comes with `latest(world, "land")`, which copies it again only once it is another. A build tool keeps what is being drawn to itself (`draft.ts`), and tells at once how it would fit from `src/protocol/fits.ts`, which reads the page's copy of the map and changes nothing. What is finished goes to the rules as `send(world, { type: "build", drawn })`, where it is looked at once more. What is drawn comes from that copy too: after the rules have had their turn in a frame, `src/sim/copy.ts` finds what changed of it, and `src/protocol/copy.ts` makes it so in the page's world, with objects of the same classes. Something new that is drawn, or a new class of it, is listed in `src/sim/copied.ts`; the rest of the rules is empty in the page's world. `src/protocol/view.test.ts` fails when a file of the page looks at anything else of the rules. A check that sets something up in the full game does so in `rulesOf(app.world)`, and sees it in `app.world` after the next step.

| file | what |
| --- | --- |
| `src/sim/index.ts` | `SimPlugin`: every rule, in the order they run |
| `src/protocol/index.ts` | `send`, `look` and `latest`: how the page and the picture reach the rules |
| `src/sim/commands.ts` | `COMMANDS`: all a player can have done, by name; `createSim` takes the same ones |
| `src/sim/panels.ts` | `PANELS`: all that can be looked up, by name; each is made in a `panels.ts` beside its rules |
| `src/protocol/fits.ts` | how what is being drawn would fit on the map |
| `src/drawing.ts` | `build`: hands over what a build tool made |
| `src/sim/serve.ts` | the rules' end of the protocol: `prepare` takes up what a game starts with, `inProcess` carries out and answers on the same thread |
| `src/protocol/local.ts` | `ConnectPlugin`: starts the rules, on another thread or on this one, has them go on in each frame, and keeps the copy; `Starting`: what the page has a game start with; `rulesOf`: their world when they are on this thread, for checks |
| `src/protocol/host.ts` | `Host`: the rules at work in their world, for either thread |
| `src/protocol/remote.ts`, `worker.ts` | the two ends of rules on another thread, with what they send each other in `messages.ts` |
| `src/sim/copied.ts` | what the page is to have a copy of, and the classes in it |
| `src/sim/copy.ts` | `Copier`: what changed of that since the last time, as plain data |
| `src/protocol/copy.ts` | `Copy`: puts those changes in place in the page's world |
| `src/sim/debug.ts` | what the console has the rules do or tell, by the command's name |
| `src/sim/chance.ts` | what the rules leave to chance, from the map's seed |
| `src/sim/saved.ts` | what of the rules is saved, what isn't and why, and `SAVE_FORMAT` |
| `src/sim/save.ts` | `writeSave` and `readSave`: that as text, and back in place in a new game |
| `src/sim/save-file.ts` | the file: what is said of the farm, and each part with a checksum, to be read also when it is damaged |
| `src/sim/hash.ts` | `hashSim`: a hash of each part of the game's state, to tell whether two runs went the same |
| `src/view/index.ts` | `ViewPlugin`: everything that draws or listens, in the order it runs, and the lights and sky |
| `src/view/vehicles.ts` | the model (or box) entities of each vehicle, posed from its state |
| `src/view/between.ts` | `shownVehicle`: a machine on its way between two ticks, for all that draws on one |
| `src/view/structures.ts`, `shapes.ts` | the entities of each building, the ghost being placed and the planned ones; the meshes of their parts |
| `src/view/ground.ts` | what the tools share: the ground under the cursor, clicks on an outline, draped lines and posts |
| `src/view/screen.ts` | screen-to-world rays and world-to-screen projection |
| `src/terrain/noise.ts` | seeded Perlin noise + fBm |
| `src/terrain/generate.ts` | `TerrainSettings`, presets, the layered generator, `heightAt`, farmable/water stats, a good starting point, the chunk mesh |
| `src/terrain/worker.ts` | builds heightmaps off the main thread |
| `src/terrain/material.ts` | terrain shader (TypeGPU): lifts the chunks from the heightmap texture, blends the four surfaces, draws fields, roads and distant crops |
| `src/terrain/view.ts`, `textures.ts` | `TerrainViewPlugin`: terrain chunks and their level of detail, and water; the textures of the heights and of what covers the ground |
| `src/terrain/index.ts` | `TerrainPlugin`: the heightmap, `regenerate` / `requestRegenerate`, and the deformation layer (`deformTerrain`, `settleTerrain`, `resetTerrainEdits`) |
| `src/terrain/ground.ts` | what covers the ground at 1 m per cell: `PagedGrid`, and the `Ground` resource with field cover and the distances to road and area edges |
| `src/terrain/deform.ts` | the terrain tools' brush: falloff, flatten, raise/lower, smooth and rim smoothing on a heightmap and its deformation layer |
| `src/terrain/soil.ts` | simulated soil per heightmap sample, texture class, fertility, how well crops suit it |
| `src/fields/geometry.ts` | polygon area, perimeter, point-in-polygon, self-intersection, cells inside |
| `src/fields/stats.ts` | `fieldStats`: size, terrain and soil statistics for one field |
| `src/fields/outline.ts` | an outline drawn by its corners, shared by fields and ground areas: adding one, and why it can't be closed |
| `src/fields/index.ts` | `FieldsPlugin`: drawing, renaming and deleting fields, and their crops growing |
| `src/fields/panels.ts`, `src/fields/status.ts` | the data for the list and the card of fields and for the rotations, and what is said of the work on a field |
| `src/fields/draft.ts`, `input.ts`, `view.ts` | the field being drawn; the field tool's keys and clicks; the outlines |
| `src/fields/cover.ts` | writes fields and their crops into the ground cover, and counts cells sown or cut |
| `src/fields/crop-types.ts` | the grain crops and grass: months, yields, prices, colours, and how they grow, ripen and are lost by date |
| `src/fields/crops.ts` | `CropsPlugin`: keeps shared tiles of crop tufts laid out around the camera |
| `src/countryside/layout.ts`, `worker.ts` | `layOut`: a map's roads, markets and plots from its heightmap, worked out off the main thread |
| `src/countryside/roads.ts` | which places the roads join, and the way they take over the ground and across rivers |
| `src/countryside/markets.ts` | spots for markets beside the roads |
| `src/countryside/parcels.ts`, `polygons.ts` | cuts the land between the roads into plots |
| `src/countryside/index.ts` | `CountrysidePlugin`: puts the layout on the map |
| `src/countryside/land.ts`, `land-view.ts` | `Land`: who owns what, buying it, and what may be done where; the outlines |
| `src/countryside/neighbours.ts` | `NeighboursPlugin`: who the neighbours are, their fields, and sowing and cutting them in season |
| `src/countryside/choice.ts` | `MapChoice`: the map a game is started with, and having another made |
| `src/countryside/samples.ts` | soil samples of the player's land: taking one, its results, and what is known under a field |
| `src/countryside/panels.ts` | the data for who owns what, a plot's card, having soil sampled, and auctions |
| `src/countryside/survey.ts` | the soil and what each crop would give, place by place, on a sampled plot |
| `src/overlays/index.ts` | `Overlay`, `OverlayPlugin`: soil types and crop yields as colors over sampled land |
| `src/countryside/auction.ts`, `input.ts` | `AuctionPlugin`: when land comes up for sale, the bidding, and handing it over; the game hears no keys meanwhile |
| `src/contracts/index.ts` | `ContractsPlugin`: accepting contracts, starting the work, deadlines and pay |
| `src/contracts/panels.ts` | the data for the contracts panel and a neighbour's field |
| `src/contracts/offers.ts` | which neighbours and markets offer what, and when |
| `src/contracts/machines.ts` | the machines and the time a contract takes, and what the farm lacks |
| `src/contracts/state.ts` | `Contracts`: the list, and `mayWork`, whether the player may do some work on a field |
| `src/roads/crossing.ts` | where a drawn road needs a bridge, where its ends go, and why it can't have one |
| `src/roads/bridges.ts`, `src/vehicles/floors.ts` | how high a bridge's deck is, and driving on it |
| `src/roads/bridge-view.ts` | what bridges are built of |
| `src/economy/clock.ts` | `Clock`: game time, which passes in whole ticks of a tenth of a second, its speed and pausing, dates and durations |
| `src/economy/money.ts` | `Money`: spending, earning and paying back |
| `src/economy/credit.ts` | the bank's rules: credit score, how much it lends, interest rates and installments |
| `src/economy/net-worth.ts` | what everything the player has is worth |
| `src/economy/loans.ts` | `LoansPlugin`: loans, their installments and misses, and interest below zero |
| `src/economy/purchases.ts` | all that can be bought on a loan, the offers for it, and buying it |
| `src/economy/repossession.ts` | what the bank takes back, and what that pays |
| `src/economy/difficulty.ts` | `Difficulty`: the levels, what each multiplies, and prices as they are in this game |
| `src/economy/prices.ts` | what everything costs in a normal game and how long it takes |
| `src/economy/market.ts` | `MarketPlugin`: how a market's price drifts, falls and recovers, sell orders and payment |
| `src/production/recipes.ts` | what each production makes of what, how fast and at what cost, and the reckoning behind it |
| `src/production/production.ts`, `buildings.ts` | `Production`: a store that works up what is in it; and the five of them |
| `src/production/index.ts` | `ProductionPlugin`: when they work and what that costs, and what is brought to them and taken away |
| `src/production/panels.ts` | the data for the card of a mill or the like |
| `src/ui-production.ts` | a production's card |
| `src/animals/herds.ts` | what each kind of animal needs and gives, and the reckoning behind it |
| `src/animals/barn.ts`, `buildings.ts` | `AnimalBarn`: animals, their care and what is in store for them; the three barns and the manure store |
| `src/animals/index.ts` | `AnimalsPlugin`: time in the barns, what is brought to them and kept for them, buying and selling animals |
| `src/animals/panels.ts` | the data for the cards of barns with animals and manure stores |
| `src/animals/spots.ts`, `outside.ts`, `view.ts` | where animals stand and walk in a barn and on the free grass around it, and drawing them |
| `src/ui-animals.ts` | the cards of barns and manure stores |
| `src/vehicles/livestock.ts` | feed mixer, straw blower, milk tanker, livestock trailer and manure spreader |
| `src/vehicles/loaders.ts` | the wheel loader, and the bucket and arms it has in common with the tractor with a front loader |
| `src/vehicles/semis.ts` | the two semi-trucks and their four trailers |
| `src/planning/drawn.ts` | `Drawn` and `layDown`: what comes from the build tools, built or planned |
| `src/planning/intake.ts` | `Intake`: where what was drawn is put into the plan, and what later drawings have to fit in with; the sandbox switch |
| `src/planning/jobs.ts` | turns a plan into priced jobs, and which of them stand on moved ground |
| `src/planning/index.ts` | `PlanningPlugin`: the plan, confirming it, construction, sending a new field to be ploughed, cancelling and refunds |
| `src/planning/panels.ts` | what the plan, what is being built and the dock's buttons show |
| `src/planning/view.ts` | the outlines of what is planned and being built |
| `src/removal.ts` | the second press that deleting takes |
| `src/haul/index.ts` | `HaulPlugin`: when combines stop to be emptied, and the haulers' trips between them, the silos, the markets and where they are kept |
| `src/path-debug/index.ts` | `PathDebugPlugin`: vehicle paths drawn on the map |
| `src/console/index.ts` | `Console`: running a typed line, its output and history, `register` for commands |
| `src/console/commands.ts` | the console's general commands; add new ones here or in `debug.ts`, and what they need of the rules in `src/sim/debug.ts` |
| `src/console/debug.ts` | the commands that look into the game, move time and set things up |
| `src/roads/networks.ts` | which roads hang together |
| `src/map-debug/index.ts` | `MapDebugPlugin`: the road network and building bounds drawn on the map |
| `src/ui-console.ts` | the console's window and keys |
| `src/ui-paths.ts` | the waypoint labels and the list of vehicle paths |
| `src/haul/loading.ts` | `LoadingPlugin`: loaders that take grain from the floor of a flat grain storage to what waits there, and who drives them |
| `src/haul/dividing.ts` | dividing a flat grain storage, and keeping its compartments for a grain |
| `src/haul/trips.ts` | what everything that hauls shares: the way along the roads, and taking turns at a dock |
| `src/haul/bales.ts` | `BaleHaulPlugin`: collecting bales off the fields into hay shelters, and taking them to markets that buy straw or hay |
| `src/bales/stack.ts` | the sizes of bales, and how they are stacked on a trailer or in a shelter |
| `src/bales/rows.ts` | the rows that bales lie in on a field, and the way past them |
| `src/bales/index.ts`, `view.ts` | `Bales`: what lies on the fields; `BalesPlugin` draws every bale there is |
| `src/haul/view.ts` | draws the grain in beds, on the grate and falling |
| `src/fields/field-work.ts` | what harvesting, sowing, working the soil and looking after crops share: lanes over a field, the trip there and back, marking the ground worked |
| `src/fields/crew.ts` | several machines on one field: dividing it between them, their progress together, and `FieldWorks`, the list of kinds of field work that can be shared |
| `src/fields/harvest.ts` | `HarvestPlugin`: the harvest job for a `Harvester` vehicle, and cutting the crop in the ground cover |
| `src/fields/sowing.ts` | `SowingPlugin`: expected yield, orders to sow, and what the seed drill leaves behind it |
| `src/fields/tillage.ts` | `TillagePlugin`: orders to break new ground and work a field's soil, which tool a rotation takes, and what it adds to the yield |
| `src/fields/treatment.ts` | `TreatmentPlugin`: fertilizing and spraying: when each can be done, what it takes and adds, and the orders for it |
| `src/fields/treatment-view.ts` | draws granules behind spreaders and mist under booms |
| `src/fields/irrigation.ts` | `IrrigationPlugin`: the water tanker's work: when a field can be watered, what is missing, and the orders for it |
| `src/fields/sprinkling.ts` | sprinklers, and water tanks filling up by themselves |
| `src/fields/irrigation-view.ts` | draws the water under the boom and from a sprinkler, and a sprinkler's reach |
| `src/fields/weeds.ts` | how many weeds a crop gets, how they spread by date, and the yield they take |
| `src/fields/baling.ts` | `BalingPlugin`: orders to bale a field's straw or hay, and dropping the bales |
| `src/fields/mowing.ts` | `MowingPlugin`: orders to mow a field's grass, the rows it leaves, and what a cut gives |
| `src/fields/sward.ts` | grass that stays: growing again after a cut, and ploughing it up |
| `src/fields/header-trip.ts` | a combine out with its header: towing it, taking it on at the field, laying it back and towing it home |
| `src/fields/wagon-stand.ts` | where the header's wagon is left beside a field, and the ways round it |
| `src/fields/rain.ts` | combines and mowers waiting in their lanes while it is wet |
| `src/ui-grass.ts` | what a field's card says about grass, and its buttons |
| `src/fields/supplies.ts` | what field work takes out of the farm's stores: `suppliedByFarm` (whose stores a field uses), what is missing, and `storeSupply`, which fills a tool and puts back what is left in it |
| `src/fields/tractor-work.ts` | a tractor's job with a seed drill, a soil tool, a mower, a baler, a spreader or a sprayer, or that of a sprayer that drives itself: fetching it, the lanes, going on to the next field, and bringing it back |
| `src/fields/grain-material.ts` | crop shader (TypeGPU): procedural stalks, ears and maize leaves on cut-out cards, with wind sway; stands them on the ground where a crop grows, as high and ripe as it is |
| `src/seasons.ts` | how the land looks at a date: snow, autumn leaves, bare trees, dull and fresh grass |
| `src/weather/spells.ts` | the weather of any day, from the map's seed and the date |
| `src/weather/panels.ts` | the data for the weather report and the weather on a field's card |
| `src/weather/state.ts` | `Weather`: today's weather, setting it by hand, and whether it is too wet to cut |
| `src/weather/soil-water.ts`, `moisture.ts` | how wet soil gets and dries, and the wetness of each of the player's fields; `water` adds some |
| `src/weather/loss.ts` | what drought, wet, frost and storms take off a crop's yield |
| `src/weather/forecast.ts` | the weather report and its warnings |
| `src/weather/look.ts` | `WeatherLookPlugin`: sky and light by the weather, and rain and snow around the camera |
| `src/ui-weather.ts` | the report, the top bar's weather, and the weather on a field's card |
| `src/sound/rain.ts` | the sound of rain |
| `src/areas/index.ts` | `AreasPlugin`: drawing, selecting, resurfacing and deleting ground areas |
| `src/areas/draft.ts`, `input.ts`, `view.ts` | the area being drawn; the area tool's keys, clicks and snapping; the outlines |
| `src/areas/surface.ts` | writes the areas' edge distances into the ground, one per surface |
| `src/vehicles/vehicle.ts` | `Vehicle`: the base class, with standard values, path driving, fuel, terrain tilt, and how the parts of its model are turned and moved |
| `src/vehicles/rig.ts` | quaternion and pose helpers for posing a model's nodes |
| `src/vehicles/categories.ts` | `Carrier` (`Harvester`, and the `Puller`s `Tractor` and `SemiTruck`), `Implement` (`Trailer`, `Drill`, `Tillage`, `Header`, `HeaderWagon`), `Truck`: category classes with their standard values, and how a towed one follows |
| `src/vehicles/bed.ts` | `TippingBed`: the grain in a truck's or trailer's bed, and tipping it |
| `src/vehicles/models.ts` | concrete models (`CombineHarvester`, `CompactCombine`, `MediumCombine`, `LargeCombine`, `UtilityTractor`, `RowCropTractor`, `LoaderRowCropTractor`, `TrackedTractor`, `GrainTruck`, `GrainTrailer`, `SmallSeedDrill`, `MediumSeedDrill`, `LargeSeedDrill`, the twelve soil tools, `GrainHeader`, `DraperHeader` and their wagons) and `VEHICLE_MODELS` |
| `src/vehicles/stats.ts` | what a vehicle's card says about it |
| `src/vehicles/panels.ts` | the data for the machines list, a vehicle's card and the vehicle paths |
| `src/selection.ts` | what the player has picked, and what is under the cursor |
| `src/vehicles/index.ts` | `VehiclesPlugin`: the vehicle list, `addVehicle` / `removeVehicle`, and the system that drives them |
| `src/build.ts` | `BuildPlugin`: the build tool, its keys and clicks, the terrain and clearing brushes, and the selection |
| `src/boxes.ts` | cached box materials for box-drawn vehicles, buildings and ghosts |
| `src/roads/graph.ts` | `RoadGraph`: road types, joining and splitting, junctions at crossings, deletion, the road distances the terrain draws, and road outlines |
| `src/roads/curve.ts` | road shapes: bends and arcs, as centerline points close enough to look smooth, with their tightest radius |
| `src/roads/route.ts` | `route`: a path over roads plus off-road links, to a point or a field's edge, quickest or keeping to the roads, as waypoints with speed limits |
| `src/roads/index.ts` | `RoadsPlugin`: drawing, selecting and deleting roads, and keeping the road distances up to date |
| `src/roads/panels.ts`, `src/areas/panels.ts`, `src/barriers/panels.ts` | the data for the cards of roads, areas, hedges and fences |
| `src/roads/draft.ts`, `input.ts`, `view.ts` | the road being drawn; the road tool's keys and clicks; the outlines of the road being drawn |
| `src/structures/structure.ts` | `Structure`: the building base class, with footprint, floor height, parts and ghost colours |
| `src/structures/parking.ts` | `Parking`: bays, aprons, and the paths out of and back into a bay; the open and covered parking spaces, and `CombineParking` with its pairs of bays |
| `src/structures/filter.ts` | what a bay is for: filters by model, the tree they are chosen from, and what fits where |
| `src/structures/barn.ts` | `VehicleBarn` and `CombineBarn`: the sheds' sizes and parts |
| `src/hitching.ts` | tractors finding, fetching and returning implements |
| `src/workers/index.ts` | who drives the machines: how many are free, hiring, dismissing and wages |
| `src/workers/seasonal.ts` | `WorkersPlugin`: what work there is, and cabins hiring for it |
| `src/relocate.ts` | `RelocatePlugin`: moves machines out of bays that are no longer for them |
| `src/shop.ts`, `src/shop-preview.ts`, `src/shop-pictures.ts` | `ShopPlugin`: what is looked at in the shop, the bay outlined on the map, the turning picture with its own camera, and the still pictures of the categories |
| `src/structures/avoid.ts` | `avoidBuildings`: the shortest way round the buildings a path would cut through |
| `src/structures/farm.ts` | the farm buildings: farmhouse, workers' cabin, shed, greenhouse, silo, hay shelter and slurry tank |
| `src/structures/flat-storage.ts` | the flat grain storage: its compartments, the places where vehicles are loaded, and its parking space |
| `src/ui-flat-storage.ts` | its card |
| `src/structures/housing.ts` | `Housing`: a building workers live in, and what is known of each of them |
| `src/structures/supplies.ts` | the seed silo, fertilizer silo and liquid tank |
| `src/economy/supplies.ts` | `SuppliesPlugin`: buying for them, by hand or when little is left |
| `src/ui-supplies.ts` | their card |
| `src/structures/water.ts` | the water tank, water pump and sprinkler |
| `src/ui-water.ts` | their cards, and watering on a field's card |
| `src/structures/dock.ts` | `Dock`: what vehicles back up to; `GrainDock`: the grate in front of a silo or market, and tipping at it |
| `src/structures/market.ts` | `Market`: its building, and its price and sell order for each grain, straw and hay |
| `src/structures/index.ts` | `StructuresPlugin`: placing and deleting buildings, ordering, delivering and parking vehicles |
| `src/structures/panels.ts` | the data for the cards of buildings and their bays, and for the shop |
| `src/structures/placing.ts`, `input.ts` | the building being placed; the keys that turn, delete and leave a building, and Ctrl+wheel |
| `src/barriers/pieces.ts` | splits a hedge or fence line into pieces, with its gates and the gaps at roads and buildings |
| `src/barriers/meshes.ts` | the hedge, fence and gate meshes |
| `src/barriers/index.ts` | `BarriersPlugin`: drawing, selecting and deleting hedges, fences and gates |
| `src/barriers/draft.ts`, `input.ts`, `view.ts` | the hedge or fence being drawn, and the gate being placed; their tools' keys, clicks and snapping; their pieces, seated on the ground, and the outlines |
| `src/vegetation/placement.ts` | `placePlants`: where each tree and bush grows, decided per grid cell from the seed |
| `src/vegetation/meshes.ts` | the low-poly tree and bush meshes, and the grass patch |
| `src/vegetation/materials.ts` | shaders (TypeGPU): plants with wind and a tint each; grass that reads the ground, fields and roads from the terrain's textures |
| `src/vegetation/obstacles.ts` | `Obstacles`: which ground everything built keeps clear of trees and bushes |
| `src/vegetation/planted.ts`, `planting.ts`, `planted-view.ts` | `Planted`: trees and bushes planted by hand; the one in hand; drawing them |
| `src/vegetation/index.ts` | `VegetationPlugin`: how much grows, what is cleared, and what is built that keeps plants away |
| `src/vegetation/view.ts` | `VegetationViewPlugin`: draws plants in step with the terrain, fields, roads and buildings, and lays the grass around the camera |
| `src/picking.ts` | where a ray meets the terrain or a box |
| `src/rts-camera.ts` | `RtsCameraPlugin`: focus point, yaw and zoom, eased toward input; limits follow the map size |
| `src/depth-of-field/focus.ts` | how blurred a depth is (shared by the shaders and tests), and the fade with zoom |
| `src/depth-of-field/shaders.ts` | the three passes (TypeGPU): half-resolution prefilter, disc blur, composite |
| `src/depth-of-field/index.ts` | `DepthOfFieldPlugin`: on/off and strength, the focus distance, and the passes before tonemapping |
| `src/frame-stats.ts` | counts engine frames for the FPS readout |
| `src/ui.ts` | puts everything over the map together, and the FPS counter |
| `src/ui-fields.ts` | the Fields panel and the selected field's card |
| `src/ui-build.ts` | the build menu's tabs, the brush controls and the hint line |
| `src/ui.css` | how it all looks: the ledger's colors, lettering and layout |
| `src/ui-icons.ts` | the line drawings on buttons |
| `src/dock.ts`, `src/ui-dock.ts` | `DockPlugin`: which panel is open above the dock, and the dock's buttons |
| `src/ui-machines.ts` | the Machines panel |
| `src/ui-workers.ts` | who lives in a house, hiring, and the drivers in the Machines panel |
| `src/settings.ts`, `src/ui-settings.ts` | `SettingsPlugin`: the menu under Esc, the map being drafted, and the graphics choices |
| `src/ui-settings-*.ts` | the menu's pages, one each; `-rows` has the sliders, switches and lists they are made of, and `-difficulty` the rules that two of them show |
| `src/preferences.ts` | choices kept between visits: reading, checking and storing them |
| `src/controls.ts`, `src/shortcuts.ts`, `src/ui-keys.ts` | how the view moves; which key does what, and changing that; keys as they are written on buttons and in hints |
| `src/gameplay.ts`, `src/auto-pause.ts`, `src/units.ts` | the player's choices on the Gameplay page; pausing by itself; hectares and acres |
| `src/fullscreen.ts` | full screen, in the browser and in the desktop shell |
| `src/main-menu.ts`, `src/ui-main-menu.ts` | `MainMenuPlugin`: the menu before a game, the view going around behind it, and starting the game |
| `src/saves.ts` | where saves are kept in the browser, and which the game takes away again |
| `src/saving.ts`, `src/ui-saves.ts` | `SavingPlugin`: saving the farm, by the player or by itself, and opening one, for which the page is loaded again; the menu's page for it |
| `src/ui-structures.ts` | the parking card (bays and their filters) and the road card |
| `src/ui-vehicle.ts` | the vehicle card |
| `src/ui-shop.ts` | the shop's window |
| `src/loan-desk.ts` | `LoanDesk`: what is to be bought on a loan, while one is chosen |
| `src/ui-loan.ts` | the window with the four loans, and the button that opens it |
| `src/ui-bank.ts` | the dock's Bank panel, and the bank's news |
| `src/ui-economy.ts` | the bar at the top: date, speed and money |
| `src/ui-plan.ts` | the plan and what is under construction |
| `src/ui-market.ts` | a market's card |
| `src/ui-land.ts` | the Land panel and a plot's card |
| `src/ui-overlays.ts` | the Overlays panel, and the rows that have land sampled |
| `src/ui-auction.ts` | the news of an auction, and its window |
| `src/ui-contracts.ts` | the Contracts panel, its news, and its rows on a field's card |
| `src/new-game.ts` | starting over on another map: remembers it, and loads the page again |
| `src/ui-decor.ts` | the card of a ground area, farm building, hedge, fence or gate |
| `public/models/combine.glb` | the low-poly combine: body, wheels, unloading auger, header with cross auger and reel |
| `public/models/tractor.glb` | the low-poly row-crop tractor: body, wheels, `Hitch` |
| `public/models/combine-medium.glb`, `combine-large.glb` | the larger combines, without headers: body, wheels or tracks, `Feeder` with `Coupling`, unloading auger with `Spout` |
| `public/models/header-medium.glb`, `header-large.glb` | their headers: `Reel`, `Header_Auger`, `Hitch` |
| `public/models/header-wagon-short.glb`, `header-wagon-long.glb` | the wagons those are towed on |
| `public/models/tractor-medium.glb`, `tractor-large.glb` | the larger tractors: body, wheels or tracks, `Hitch`; the large one with a steering `Frame_Front` |
| `public/models/plough-*.glb`, `cultivator-*.glb`, `disc-*.glb`, `seedbed-*.glb` | the soil tools, `small`, `medium` and `large`: body, wheels on the trailed ones, folded `Wing_…` nodes hinged where they open, `Hitch` |
| `public/models/spreader-*.glb`, `sprayer-*.glb` | the fertilizer spreaders, with turning `Disc_L` and `Disc_R`, and the sprayers, with `Boom_…` nodes folded along them and the `Boom_Frame` that lowers them; `Hitch` on the towed ones |
| `tools/models/` | the script that writes the spreaders, the sprayers, the header wagons, the semi-trucks and their trailers, the wheel loader and the front loader on the tractor: `bun tools/models/build.ts` |
| `public/models/mower*.glb` | the disc mowers: body, wheels on the trailed ones, turning `Reel`; the large one with `Reel_L` and `Reel_R` upright on its folded wings `Wing_L` and `Wing_R`; `Hitch` |
| `public/models/baler-*.glb` | the balers, `small`, `medium` and `large`: body, wheels, turning `Pickup` and `Flywheel`, `Hitch` |
| `public/models/bale-loader.glb`, `bale-trailer.glb` | the self-loading bale trailer: body, wheels, `Arm`, tipping `Bed`, `Hitch`; and the flat one |
| `public/models/drill-*.glb` | the seed drills, `small`, `medium` and `large`: body, wheels on the trailed ones, `Wing_…` nodes drawn folded, `Hitch` |
| `public/models/truck.glb` | the low-poly grain truck: body, wheels, tipping `Bed` and `Tailgate` |
| `public/models/trailer.glb`, `trailer-*.glb` | the grain trailers: body, wheels, tipping `Bed` and `Tailgate`, `Hitch` |
| `tools/models/builds/sizes/` | the 3D Builds sources of the small and large trailers, mowers, self-propelled sprayers, water tankers and machines for animals; `tools/models/from-builds.ts` writes their models |
| `public/models/wheel-loader.glb`, `tractor-medium-loader.glb` | the loaders: body, wheels, `Loader_Arm` hinged on the machine and `Bucket` at its end |
| `public/models/semi-small.glb`, `semi-large.glb` | the semi-trucks: body, wheels, `Hitch` on the plate |
| `public/models/semi-tipper-*.glb`, `semi-milk.glb`, `semi-box.glb` | their trailers: body, wheels, `Legs`, `Hitch`; the tippers with `Bed` and `Tailgate` |
| `src/sound/index.ts` | `SoundPlugin`: the soundtrack and the engines, resting in a hidden tab |
| `src/sound/soundtrack.ts` | the songs, streamed one after another in random order |
| `src/sound/engines.ts` | the engine sound of every vehicle that is driving, by its distance and direction from the camera |
| `public/music/`, `public/sounds/` | the songs, and the tractor's and combine's engine loops |
| `src/game.ts` | `GamePlugin`: the rules and the picture together, pausing and new worlds |
| `src/light-drawing.ts` | drawing small, without shadows and without the map, for the browser checks on machines without a GPU |

Heights are absolute meters, with the water at 0. Coverage sliders use the mask value at that percentile of the map, so 0.25 means about a quarter of the map. 

### how it stays fast on a big map

- **Terrain**: one 1025×1025 heightmap for any map size (4 m between samples at 4 km), drawn as 16×16 chunks. Each chunk picks one of five meshes by its distance from the camera, with skirts to hide the seams; the vertex shader lifts them from the heightmap, so changing the terrain only rewrites the texture.
- **Fields and roads** are stored at 1 m per cell in 64 m pages that exist only where something is. Drawing a field, building a road or cutting a swath updates and uploads only the cells it touches.
- **Crops** are drawn as stalks within 320 m of the camera, from a fixed pool of shared tiles. The shader looks up each tuft's root in the ground cover and drops it where no crop stands. Beyond that distance the terrain is coloured like the crop, so the number of fields doesn't matter. How far a crop has grown is one texel per field, so growing never rewrites the ground.

## checks

```bash
bun check                          # typecheck
bun test                           # noise, heightmap, camera, picking, geometry, soil, crop, harvest-path, vehicle, road, route, barn, terrain brush and vegetation logic, and the console
bun tools/sim.ts --months 12        # plays a farm without a picture, and prints how it goes and where the time went; `--help` for more
bun tools/save.ts farm.json          # shows what is in a saved farm, damaged or not; compares two, or plays one on
bun test ./tests/countryside.test.ts  # a map's own roads, bridges and markets, and a truck that sells at one
bun test ./tests/crew.test.ts      # two combines, then two tractors, share a field, join on the way, and help on rotations; a farmer alone harvests
bun test ./tests/headers.test.ts   # combines tow their headers to the field, take them on there, harvest and tow them back
bun test ./tests/implements.test.ts  # buys the twelve soil tools, and has tractors move some to other spaces
bun test ./tests/seasons.test.ts   # a farm year: sows with the drill, harvests in time and too late, and keeps grains apart
bun test ./tests/tillage.test.ts   # ploughs, harrows and prepares a seedbed, with wings opening on the field, and sows in it
bun test ./tests/treatment.test.ts # spreads and sprays a field with each of the six machines, clears weeds, and leaves it to a rotation
bun test ./tests/baling.test.ts    # bales a field with each baler, brings the bales in, and sells them to a market
bun test ./tests/baling-rotation.test.ts  # a rotation has its straw baled, or goes on without; a full shelter, and orders taken back
bun test ./tests/parking.test.ts   # builds a row of spaces, buys into them by filter, sows with a fetched drill, and moves machines when filters change
bun test ./tests/semis.test.ts     # semi-trucks empty a combine, tip at a silo and sell at a market
bun test ./tests/flat-storage.test.ts  # two grains in one hall, a loader and who drives it, and what happens when that is called off
bun test ./tests/rotation.test.ts  # fields that follow a rotation, with nobody doing a thing
bun test ./tests/machines.node.ts  # every machine in the shop, drawn from its model; from here on the renderer draws
bun test ./tests/terrain.node.ts   # renders frames with the real renderer through Dawn (needs a Vulkan driver, e.g. mesa-vulkan-drivers)
bun test ./tests/repeatable.node.ts  # the drawn game goes as its rules do alone, and a tractor moves evenly from frame to frame
bun test ./tests/fields.node.ts    # draws a field with simulated clicks, checks the soil, wheat, harvest and stats in the frame
bun test ./tests/drills.node.ts    # the three seed drills unfold, sow a field each and fold again
bun test ./tests/hauling.node.ts   # empties a combine into a trailer and a truck, and tips both at a silo
bun test ./tests/map-debug.node.ts  # the console's map overlays, what it tells about the ground, and stepping and skipping time
bun test ./tests/overlays.node.ts  # soil types and crop yields over sampled land, in winter and summer
bun test ./tests/economy.node.ts   # plans, pays, builds over months, orders vehicles, and sells a harvest to a market
bun test ./tests/production.node.ts  # each production, store and sprinkler, drawn from its model
bun test ./tests/animals.node.ts   # each barn with its animals in it
bun test ./tests/weather.node.ts   # a sprinkler turns; rain, storm and snow in the frame
bun test ./tests/grass.node.ts     # mows grass, bales the hay and brings it in, and mows it again; short and tall grass in the frame
bun test ./tests/structures.node.ts  # places a barn, buys vehicles, draws every road type, and harvests a field from the barn along a road
bun test ./tests/depth-of-field.node.ts  # compares frames with depth of field on and off: focus, distance, foreground, overview
bun test ./tests/bridges.node.ts     # draws a road over a river, pays for the bridge, waits for it and drives over it
bun test ./tests/curved-roads.node.ts  # draws curved and smooth roads with simulated clicks and checks them in the frame
bun test ./tests/terrain-tools.node.ts  # flattens, raises, lowers and smooths with the mouse; checks soft edges, the deformation layer, buildings and stats
bun test ./tests/decorations.node.ts  # builds a farmyard with simulated clicks: ground areas, farm buildings, hedges, fences, gates, planting and clearing
bun test ./tests/vegetation.node.ts  # trees, bushes and grass in the frame; clearing for fields, roads and a barn; riding terrain edits
bash tests/run.sh tests/fields.node.ts land.e2e.ts  # any of these on a machine without a GPU; `renderer` or `browser` for all of a kind
bunx playwright test               # startup, the menu, the panels, buying land, sampling its soil, an auction, the contracts, the weather report, the plan, the console and the soundtrack in the browser
```

`bun run dev`, `bun run preview` and the native shell serve the page with cross-origin isolation.
