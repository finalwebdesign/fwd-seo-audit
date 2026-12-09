<div class="card mb-3">
  <div class="card-body text-center">
    <h3 class="card-title">SEO Audit {$planLabel}</h3>
    {if $active}
      <p>Run full-site scans, track your Google rankings and download your monthly reports.</p>
      <a href="{$ssoUrl}" class="btn btn-primary btn-lg" target="_blank">Open SEO Dashboard</a>
    {else}
      <p>Your SEO Audit subscription is not active. Please pay any open invoices to restore access.</p>
    {/if}
  </div>
</div>
