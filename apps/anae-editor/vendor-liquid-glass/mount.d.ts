export function mount(target: HTMLElement): {
  update(props: {
    label: string; autoLabel: string; reloadLabel: string; applyLabel: string;
    auto: boolean; saving: boolean; disabled: boolean;
    toggle(): void; reload(): void; apply(): void;
  }): void;
  dispose(): void;
};
