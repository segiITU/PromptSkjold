<script lang="ts">
	import { onMount } from 'svelte';
	import Toggle from '../popup/components/Toggle.svelte';
	import type { GroupName, Settings } from '../shared/message-types';
	import { GROUP_DEFAULT_ON } from '../shared/category-groups';
	import { loadSettings, saveSettings } from '../shared/storage';
	import { FLAG_GROUPS, UI, type Lang } from './content';

	let { lang }: { lang: Lang } = $props();

	let imageCheck = $state(true);
	let officeCheck = $state(false);
	let groups: Partial<Record<GroupName, boolean>> = $state({});
	let mode: Settings['protectionMode'] = $state('anonymize');

	onMount(() => {
		void loadSettings().then((settings) => {
			imageCheck = settings.imageCheckEnabled;
			officeCheck = settings.officeCheckEnabled;
			groups = { ...settings.groupsEnabled };
			mode = settings.protectionMode;
		});
	});

	// Detection follows the stored settings, so saving is enough.
	async function setImageCheck(checked: boolean): Promise<void> {
		imageCheck = checked;
		await saveSettings({ imageCheckEnabled: checked });
	}

	async function setOfficeCheck(checked: boolean): Promise<void> {
		officeCheck = checked;
		await saveSettings({ officeCheckEnabled: checked });
	}

	async function setGroup(id: GroupName, checked: boolean): Promise<void> {
		groups = { ...groups, [id]: checked };
		await saveSettings({ groupsEnabled: { ...GROUP_DEFAULT_ON, ...groups } as Record<GroupName, boolean> });
	}

	async function setMode(value: Settings['protectionMode']): Promise<void> {
		mode = value;
		await saveSettings({ protectionMode: value });
	}

</script>

<div class="controls">
	<h3>{UI.modeTitle[lang]}</h3>
	<div class="modes" role="radiogroup" aria-label={UI.modeTitle[lang]}>
		{#each [{ id: 'anonymize', label: UI.modeAnonymize, hint: UI.modeAnonymizeHint }, { id: 'block', label: UI.modeBlock, hint: UI.modeBlockHint }] as const as choice (choice.id)}
			<label class="mode" class:on={mode === choice.id}>
				<input type="radio" name="pk-onboarding-mode" value={choice.id} checked={mode === choice.id} onchange={() => setMode(choice.id)} />
				<span class="copy"><span class="title">{choice.label[lang]}</span><span class="hint">{choice.hint[lang]}</span></span>
			</label>
		{/each}
	</div>

	<div class="row">
		<div class="copy"><span class="title">{UI.imageCheck[lang]}</span><span class="hint">{UI.imageCheckHint[lang]}</span></div>
		<Toggle checked={imageCheck} label={UI.imageCheck[lang]} onchange={setImageCheck} />
	</div>

	<div class="row">
		<div class="copy"><span class="title">{UI.officeCheck[lang]}</span><span class="hint">{UI.officeCheckHint[lang]}</span></div>
		<Toggle checked={officeCheck} label={UI.officeCheck[lang]} onchange={setOfficeCheck} />
	</div>

	<h3>{UI.flagTitle[lang]}</h3>
	<p class="context">{UI.flagContext[lang]}</p>
	{#each FLAG_GROUPS as group (group.id)}
		<div class="row">
			<div class="copy">
				<span class="title">{group.label[lang]}</span><span class="hint">{group.covers[lang]}</span>
				<ul class="examples" aria-label={UI.flagExamples[lang]}>
					{#each group.examples as example (example.v)}
						<li><mark>{example.v}</mark><span class="arrow" aria-hidden="true">→</span><span class="sr-only">{UI.flagBecomes[lang]}</span><code>{example.ph}</code></li>
					{/each}
				</ul>
			</div>
			<Toggle checked={groups[group.id] ?? GROUP_DEFAULT_ON[group.id]} label={group.label[lang]} onchange={(checked) => setGroup(group.id, checked)} />
		</div>
	{/each}


	<aside class="pin"><strong>{UI.pinTitle[lang]}</strong><p>{UI.pinBody[lang]}</p></aside>
</div>

<style>
	.controls { display: flex; flex-direction: column; gap: 2px; }
	.modes { display: grid; gap: 6px; margin-bottom: 4px; }
	.mode { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border: 1.5px solid var(--color-border, #d6d3cc); border-radius: 10px; cursor: pointer; }
	.mode.on { border-color: currentColor; }
	.mode input { margin-top: 3px; }
	h3 { margin: 14px 0 4px; font-size: 12px; font-weight: 600; color: var(--color-muted); text-transform: uppercase; letter-spacing: 0.04em; }
	.row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: var(--border-hairline); }
	.copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
	.title { font-size: 14px; font-weight: 500; }
	.hint { color: var(--color-muted); font-size: 12px; }
	.context { margin: 0 0 6px; color: var(--color-muted); font-size: 12px; line-height: 1.5; }
	.examples { list-style: none; margin: 6px 0 2px; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 6px; }
	.examples li { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 6px; border: var(--border-hairline); font-size: 11.5px; line-height: 1.5; max-width: 100%; }
	.examples mark { padding: 0 3px; border-radius: 3px; background: #e9d5ff; color: #6b21a8; overflow-wrap: anywhere; }
	.examples code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: var(--color-ink); }
	.arrow { color: var(--color-muted); }
	.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
	.pin { margin-top: 16px; padding: 12px 14px; border-radius: 12px; background: var(--color-card); border: var(--border-hairline); font-size: 13px; }
	.pin p { margin: 4px 0 0; color: var(--color-muted); line-height: 1.5; }
</style>
