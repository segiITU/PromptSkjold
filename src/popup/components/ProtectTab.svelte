<script lang="ts">
	import type { CategoriesModel, ProtectionModel, VaultModel } from '../popup-model.svelte';
	import AddSiteBanner from './AddSiteBanner.svelte';
	import { tr } from '../../shared/i18n/store';
	import CategoryChipsCard from './CategoryChipsCard.svelte';
	import IdentityVaultCard from './IdentityVaultCard.svelte';
	import ImageCheckToggle from './ImageCheckToggle.svelte';
	import OfficeCheckToggle from './OfficeCheckToggle.svelte';
	import ProtectionModeToggle from './ProtectionModeToggle.svelte';
	import LegalCard from './LegalCard.svelte';
	import MaintenanceCard from './MaintenanceCard.svelte';
	import ProtectionStatusCard from './ProtectionStatusCard.svelte';
	import { onMount } from 'svelte';
	import { openOnboarding, termsAccepted } from '../../shared/onboarding-storage';

	let {
		protection,
		categories,
		vault,
		openPrivacyPolicy,
		openTermsOfUse,
		openImpressum
	}: {
		protection: ProtectionModel;
		categories: CategoriesModel;
		vault: VaultModel;
		openPrivacyPolicy: () => void;
		openTermsOfUse: () => void;
		openImpressum: () => void;
	} = $props();

	// Until the terms in the welcome guide are accepted, say so here (protection itself is not held back).
	let accepted = $state(true);
	onMount(() => {
		void termsAccepted().then((value) => (accepted = value)).catch(() => undefined);
	});
</script>

<div class="pk-stack">
	{#if !accepted}
		<div class="pk-notice" role="status">
			<strong>{$tr('pp.termsTitle')}</strong>
			<span>{$tr('pp.termsText')}</span>
			<button type="button" class="pk-btn pk-btn-outline pk-btn-sm" onclick={() => void openOnboarding()}>{$tr('pp.termsOpen')}</button>
		</div>
	{/if}
	<p class="pk-fine intro">{$tr('pp.intro')}</p>
	<AddSiteBanner />
	<ProtectionStatusCard
		enabled={protection.enabled}
		wasmStatus={protection.wasmStatus}
		nerStatus={protection.nerStatus}
		cpuFallback={protection.cpuFallback}
		resourceSummary={protection.resourceSummary}
		composerMatch={protection.composerMatch}
		retryLocalAi={protection.retryLocalAi}
		retrying={protection.retrying}
	/>
	<ProtectionModeToggle />
	<ImageCheckToggle />
	<OfficeCheckToggle />
	<CategoryChipsCard
		categories={categories.categories}
		enabledCount={categories.enabledCount}
		toggleCategory={categories.toggleCategory}
	/>
	<IdentityVaultCard
		memoryEnabled={vault.memoryEnabled}
		mappingCount={vault.mappingCount}
		setMemoryEnabled={vault.setMemoryEnabled}
		openVaultOptions={vault.openVaultOptions}
	/>
	<MaintenanceCard restoreDefaults={categories.restoreDefaults} clearMappings={vault.clearMappings} />
	<LegalCard {openPrivacyPolicy} {openTermsOfUse} {openImpressum} />
</div>

<style>
	.intro { margin: 0; line-height: 1.45; }
</style>
