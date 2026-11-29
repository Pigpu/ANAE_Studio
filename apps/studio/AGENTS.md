# Studio work

- B owns the professional audio workspace and its interaction, visualization, accessibility, themes, and localization. Start with the approved [Studio task](../../docs/development/tasks/sk-020-studio-mock.md).
- Consume public SDK and Runtime interfaces. Inject Mock or real Runtime at the application boundary. Keep draft layout and animation state local to Studio, and commit audio changes through the same SDK as the Agent.
- Render Agent activity from typed task and graph events. Label replay and fixture output. Keep domain-specific wording in content and use the same UI model across domains.
- Local checks are listed in the [contract guide](../../docs/contracts/README.md#兼容性与本地验收). Add the real Studio launch and test commands to the task card when the app exists.
