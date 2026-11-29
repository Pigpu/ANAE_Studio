# ANAE Core work

- A owns graph validation, command commits, registered capabilities, renderer orchestration, and lifecycle. Start with the approved [core task](../../docs/development/tasks/sk-010-core.md) and [public contracts](../../docs/contracts/README.md).
- Use public contracts and SoundGraph validation. Inject the Renderer and registration data. Keep browser UI, model services, DAW details, and domain vocabulary outside Core.
- Keep commands atomic. Validate expected revision, scope locks, parameter limits, and connections before publishing a committed event. Do not edit Studio paths in a core task.
- Local contract commands are in the [contract guide](../../docs/contracts/README.md#兼容性与本地验收). Record actual Core build and runtime commands in the task card when they exist.
