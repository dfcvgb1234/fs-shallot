import { expect, test } from "bun:test";
import { CombineHarvester, VEHICLE_MODELS, vehicleStats } from ".";

test("a vehicle's stats give its live state and its kind's values", () => {
    const combine = new CombineHarvester().place([0, 0]);
    const values = () => Object.fromEntries(vehicleStats(combine).flatMap((section) => section.rows));
    expect(values()).toMatchObject({
        Status: "Parked",
        Speed: "0 km/h",
        Fuel: "750 / 750 L",
        "Cutting width": "5 m",
        "Grain tank": "9,000 L",
        "Top speed": "25 km/h",
    });
    combine.task = "Harvesting Field 1";
    combine.drive([{ x: 0, z: 5000 }]);
    combine.advance(300);
    expect(values()).toMatchObject({ Status: "Harvesting Field 1", Speed: "25 km/h", Fuel: "738 / 750 L" });
});

test("every model has values for its kind", () => {
    for (const Model of VEHICLE_MODELS) for (const section of vehicleStats(new Model())) expect(section.rows.length).toBeGreaterThan(0);
});
