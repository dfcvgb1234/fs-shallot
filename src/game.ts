import {
    CameraBackground,
    DirectionalLight,
    GlobalAmbientLight,
    lookAtRotation,
    type Plugin,
    SunDisk,
    Transform,
    type World,
} from "@dylanebert/shallot";
import { Sky, SkyPlugin, skyBackgroundHandle } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import { GrainViewPlugin } from "./haul/view";
import { IrrigationViewPlugin } from "./fields/irrigation-view";
import { TreatmentViewPlugin } from "./fields/treatment-view";
import { StructureViewPlugin } from "./view/structures";
import { VehicleViewPlugin } from "./view/vehicles";
import { AnimalsPlugin } from "./animals";
import { AnimalViewPlugin } from "./animals/view";
import { AreasPlugin } from "./areas";
import { BalesPlugin } from "./bales/view";
import { BarriersPlugin } from "./barriers";
import { BuildPlugin } from "./build";
import { ContractsPlugin } from "./contracts";
import { CountrysidePlugin } from "./countryside";
import { AuctionPlugin } from "./countryside/auction";
import { SamplesPlugin } from "./countryside/samples";
import { LandViewPlugin } from "./countryside/land-view";
import { DepthOfFieldPlugin } from "./depth-of-field";
import { FieldsPlugin } from "./fields";
import { CropsPlugin } from "./fields/crops";
import { RotationPlugin } from "./fields/automation";
import { BalingPlugin } from "./fields/baling";
import { HarvestPlugin } from "./fields/harvest";
import { IrrigationPlugin } from "./fields/irrigation";
import { MowingPlugin } from "./fields/mowing";
import { SowingPlugin } from "./fields/sowing";
import { TillagePlugin } from "./fields/tillage";
import { TreatmentPlugin } from "./fields/treatment";
import { HaulPlugin } from "./haul";
import { BaleHaulPlugin } from "./haul/bales";
import { GoodsHaulPlugin } from "./haul/goods";
import { Clock, ClockPlugin } from "./economy/clock";
import { FrameStatsPlugin } from "./frame-stats";
import { LoansPlugin } from "./economy/loans";
import { LoanDeskPlugin } from "./loan-desk";
import { MarketPlugin } from "./economy/market";
import { SuppliesPlugin } from "./economy/supplies";
import { lightDrawing } from "./light-drawing";
import { OverlayPlugin } from "./overlays";
import { ProductionPlugin } from "./production";
import { RelocatePlugin } from "./relocate";
import { lookAtStart, RtsCamera, RtsCameraPlugin } from "./rts-camera";
import { ShopPlugin } from "./shop";
import { PicturePlugin, Sun } from "./picture";
import { randomSeed, regenerate, requestRegenerate, Terrain, TerrainPlugin } from "./terrain";
import { TerrainViewPlugin } from "./terrain/view";
import { MapDebugPlugin } from "./map-debug";
import { PathDebugPlugin } from "./path-debug";
import { VegetationPlugin } from "./vegetation";
import { WeatherPlugin } from "./weather";
import { Lights, WeatherLookPlugin } from "./weather/look";
import { WorkersPlugin } from "./workers/seasonal";

/** Whether the camera should go to the start of a world that is still being built. */
const NewWorld = { create: () => ({ pending: false }) };

/** Rebuild the world with a new seed (same settings) and recentre the camera on it.
 *  `now` builds on this thread before returning (tests); otherwise it builds in the background. */
export function newWorld(world: World, seed = randomSeed(), now = false): void {
    if (now) regenerate(world, { seed });
    else requestRegenerate(world, { seed }, 0);
    world.resource(NewWorld).pending = true;
}

export const GamePlugin: Plugin = {
    name: "Game",
    dependencies: [PicturePlugin, ClockPlugin, WeatherPlugin, WeatherLookPlugin, MarketPlugin, TerrainPlugin, TerrainViewPlugin, RtsCameraPlugin, SkyPlugin, FrameStatsPlugin, FieldsPlugin, CropsPlugin, HarvestPlugin, SowingPlugin, TillagePlugin, TreatmentPlugin, IrrigationPlugin, MowingPlugin, BalingPlugin, RotationPlugin, HaulPlugin, BaleHaulPlugin, GoodsHaulPlugin, SuppliesPlugin, ProductionPlugin, AnimalsPlugin, VehicleViewPlugin, StructureViewPlugin, GrainViewPlugin, TreatmentViewPlugin, IrrigationViewPlugin, AnimalViewPlugin, BalesPlugin, RelocatePlugin, WorkersPlugin, AreasPlugin, BarriersPlugin, CountrysidePlugin, LandViewPlugin, SamplesPlugin, OverlayPlugin, AuctionPlugin, ContractsPlugin, BuildPlugin, VegetationPlugin, DepthOfFieldPlugin, PathDebugPlugin, MapDebugPlugin, ShopPlugin, LoansPlugin, LoanDeskPlugin],
    initialize(world) {
        // Flat ambient lights every face alike, so it is kept low; the sky fill below gives the shaded side its shape.
        Object.assign(world.resource(GlobalAmbientLight), { color: 0xcfe0ff, brightness: 260 });

        const sun = world.create();
        world.add(sun, Transform, { rotation: lookAtRotation(0, 0, 0, 0.6, -1, -0.45) });
        world.add(sun, DirectionalLight, {
            color: 0xfff0d8,
            illuminance: 7000,
            shadowMapsEnabled: lightDrawing() ? 0 : 1,
            maximumDistance: 600,
        });
        world.add(sun, SunDisk, { angularSize: 0.025, glow: 0.6 });
        world.resource(Sun).entity = sun;

        // Skylight from the side away from the sun: without it, faces turned from the sun get only flat
        // ambient, and detail such as wheel hubs and tyre lugs vanishes when seen from that side.
        // No SunDisk, so the sky draws no second sun; no shadows.
        const fill = world.create();
        world.add(fill, Transform, { rotation: lookAtRotation(0, 0, 0, -0.6, -0.8, 0.45) });
        world.add(fill, DirectionalLight, { color: 0xb8d0ff, illuminance: 1600 });

        const sky = world.create();
        world.add(sky, Sky, { cloudCoverage: 0.25, cloudDensity: 0.4, hazeDensity: 0.35 });
        // The weather changes them from here on.
        Object.assign(world.resource(Lights), { sun, fill, sky });
        world.add(world.resource(RtsCamera).camera, CameraBackground, {
            background: skyBackgroundHandle(world),
        });
    },
    systems: [
        {
            name: "Game/Pause",
            update(world) {
                const clock = world.resource(Clock);
                if (world.resource(Devices).keys.pressed.has("Space")) clock.paused = !clock.paused;
            },
        },
        {
            name: "Game/Start",
            update(world) {
                const start = world.resource(NewWorld);
                const terrain = world.resource(Terrain);
                if (!start.pending || terrain.map?.settings.seed !== terrain.settings.seed) return;
                start.pending = false;
                lookAtStart(world);
            },
        },
    ],
};
