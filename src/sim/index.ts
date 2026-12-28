import type { Plugin } from "@dylanebert/shallot";
import { AnimalsPlugin } from "../animals";
import { AreasPlugin } from "../areas";
import { BarriersPlugin } from "../barriers";
import { ContractsPlugin } from "../contracts";
import { CountrysidePlugin } from "../countryside";
import { AuctionPlugin } from "../countryside/auction";
import { SamplesPlugin } from "../countryside/samples";
import { ClockPlugin } from "../economy/clock";
import { LoansPlugin } from "../economy/loans";
import { MarketPlugin } from "../economy/market";
import { SuppliesPlugin } from "../economy/supplies";
import { FieldsPlugin } from "../fields";
import { RotationPlugin } from "../fields/automation";
import { BalingPlugin } from "../fields/baling";
import { HarvestPlugin } from "../fields/harvest";
import { IrrigationPlugin } from "../fields/irrigation";
import { MowingPlugin } from "../fields/mowing";
import { SowingPlugin } from "../fields/sowing";
import { TillagePlugin } from "../fields/tillage";
import { TreatmentPlugin } from "../fields/treatment";
import { HaulPlugin } from "../haul";
import { BaleHaulPlugin } from "../haul/bales";
import { GoodsHaulPlugin } from "../haul/goods";
import { PlanningPlugin } from "../planning";
import { ProductionPlugin } from "../production";
import { RelocatePlugin } from "../relocate";
import { RoadsPlugin } from "../roads";
import { StructuresPlugin } from "../structures";
import { TerrainPlugin } from "../terrain";
import { VegetationPlugin } from "../vegetation";
import { VehiclesPlugin } from "../vehicles";
import { WeatherPlugin } from "../weather";
import { WorkersPlugin } from "../workers/seasonal";

/**
 * The whole game but what is seen and heard of it: its rules and all that they keep, as plain data. It runs without a
 * graphics device, and nothing it is made of may import one, the page, the keys and mouse, or what draws (see
 * ./imports.test.ts).
 */
export const SimPlugin: Plugin = {
    name: "Sim",
    // In the order they run in each frame, after those each of them depends on.
    dependencies: [ClockPlugin, WeatherPlugin, MarketPlugin, TerrainPlugin, FieldsPlugin, RoadsPlugin, VehiclesPlugin, StructuresPlugin, HarvestPlugin, SowingPlugin, TillagePlugin, TreatmentPlugin, IrrigationPlugin, MowingPlugin, BalingPlugin, RotationPlugin, HaulPlugin, BaleHaulPlugin, GoodsHaulPlugin, SuppliesPlugin, ProductionPlugin, AnimalsPlugin, RelocatePlugin, WorkersPlugin, AreasPlugin, BarriersPlugin, CountrysidePlugin, SamplesPlugin, AuctionPlugin, ContractsPlugin, PlanningPlugin, VegetationPlugin, LoansPlugin],
};
