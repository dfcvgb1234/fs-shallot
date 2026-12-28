import { CameraBackground, DirectionalLight, GlobalAmbientLight, lookAtRotation, type Plugin, SunDisk, Transform } from "@dylanebert/shallot";
import { Sky, skyBackgroundHandle, SkyPlugin } from "@dylanebert/shallot/extras";
import { AnimalViewPlugin } from "../animals/view";
import { AreasViewPlugin } from "../areas/view";
import { BalesPlugin } from "../bales/view";
import { BarriersViewPlugin } from "../barriers/view";
import { BuildPlugin } from "../build";
import { AuctionInputPlugin } from "../countryside/input";
import { LandViewPlugin } from "../countryside/land-view";
import { DepthOfFieldPlugin } from "../depth-of-field";
import { CropsPlugin } from "../fields/crops";
import { IrrigationViewPlugin } from "../fields/irrigation-view";
import { TreatmentViewPlugin } from "../fields/treatment-view";
import { FieldsViewPlugin } from "../fields/view";
import { FrameStatsPlugin } from "../frame-stats";
import { GrainViewPlugin } from "../haul/view";
import { lightDrawing } from "../light-drawing";
import { LoanDeskPlugin } from "../loan-desk";
import { MapDebugPlugin } from "../map-debug";
import { OverlayPlugin } from "../overlays";
import { PathDebugPlugin } from "../path-debug";
import { PicturePlugin, Sun } from "../picture";
import { PlanningViewPlugin } from "../planning/view";
import { RoadsViewPlugin } from "../roads/view";
import { RtsCamera, RtsCameraPlugin } from "../rts-camera";
import { ShopPlugin } from "../shop";
import { TerrainViewPlugin } from "../terrain/view";
import { VegetationViewPlugin } from "../vegetation/view";
import { Lights, WeatherLookPlugin } from "../weather/look";
import { StructureViewPlugin } from "./structures";
import { VehicleViewPlugin } from "./vehicles";

/** What is seen of the game, and its keys and mouse. It draws from the page's copy of what the rules keep (see ../protocol/copy). */
export const ViewPlugin: Plugin = {
    name: "View",
    // In the order they run in each frame: the camera, then the tools, then what is drawn. What rides on a machine comes after the machines.
    dependencies: [PicturePlugin, TerrainViewPlugin, RtsCameraPlugin, SkyPlugin, WeatherLookPlugin, FrameStatsPlugin, BuildPlugin, AuctionInputPlugin, VehicleViewPlugin, StructureViewPlugin, GrainViewPlugin, TreatmentViewPlugin, IrrigationViewPlugin, AnimalViewPlugin, BalesPlugin, FieldsViewPlugin, CropsPlugin, AreasViewPlugin, RoadsViewPlugin, BarriersViewPlugin, LandViewPlugin, OverlayPlugin, PlanningViewPlugin, VegetationViewPlugin, DepthOfFieldPlugin, PathDebugPlugin, MapDebugPlugin, ShopPlugin, LoanDeskPlugin],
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
};
