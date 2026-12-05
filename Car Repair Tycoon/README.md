# Car Fixing Tycoon 3D — Full .GLB 3D Assets Edition

## Binary glTF 2.0 (.glb) Models in `assets/models/`
- `garage.glb`: Complete 3D garage architecture including floor, studded perimeter walls, hazard trim, overhead steel roof trusses, tool chests, and static hydraulic lift columns.
- `player.glb`: Hierarchical Roblox-style 3D character rig with rounded-edge body meshes (`Torso`, `Head`, `FacePlane`, `LeftArmMesh`, `RightArmMesh`, `LeftLegMesh`, `RightLegMesh`), named limb pivots (`LeftArmPivot`, `RightArmPivot`, `LeftLegPivot`, `RightLegPivot`), and `WrenchMesh` used for both the player and hired worker NPCs.
- `car_sedan.glb`, `car_hatch.glb`, `car_truck.glb`, `car_super.glb`: 3D vehicle models with named interactive repair nodes (`Part_engine`, `Part_bumper`, `Part_front_tires_*`, `Part_rear_tires_*`) loaded via `THREE.GLTFLoader`.
- `lift_rails.glb`: Moving hydraulic lift rail assembly (`LeftRail`, `RightRail`) for all 3 repair bays.
- `upgrade_terminal.glb`: Interactive 3D garage upgrade terminal (`KioskBase`, `KioskTrim`, `KioskStand`, `KioskScreen`).
- `garage_sign.glb`: Overhead garage sign board (`SignBoard`).
- `spark_particle.glb`: Beveled spark particle mesh (`SparkCube`) used by the `InstancedMesh` repair spark pool.
