import {
  RefreshCw, HardDrive, Server, Cloud, Monitor, Terminal, Code2, Webhook, CloudDownload, Zap, Puzzle, DatabaseBackup, Workflow, Aperture, NotebookPen, FolderInput, Globe, FileArchive, ShieldCheck, type LucideIcon,
} from 'lucide-react';
import { t } from '@/lib/i18n';

export interface IntegrationCtx {
  workspaceId: string;
  /** Display name of the active workspace; '' until loaded. */
  workspaceName: string;
  email: string;
}

export type IntegrationSlug =
  | 'rclone' | 'webdav' | 'sftp' | 's3' | 'desktop' | 'cli' | 'rest-api' | 'extension' | 'zapier' | 'n8n' | 'lightroom' | 'obsidian' | 'wordpress' | 'badge' | 'google' | 'google-takeout'
  | 'onedrive' | 'dropbox' | 'webhooks' | 'remote-download' | 'remote-rclone';

export interface IntegrationMeta {
  slug: IntegrationSlug;
  title: string;
  description: string;
  tag: string;
  icon: LucideIcon;
  /** Optional brand-logo image (public path). When set, cards/headers render it instead of `icon`. */
  iconSrc?: string;
  /**
   * Small icon pinned to the corner of the logo tile. remote-rclone wears a
   * globe over the rclone mark: the copy runs on dosya's servers, so a user who
   * knows rclone as a command-line tool sees nothing to install.
   */
  badge?: LucideIcon;
  /** External marketing docs page for this integration (omitted when none exists, e.g. Google Drive). */
  docsUrl?: string;
  /**
   * Still behind a server-side rollout gate: the directory card and search
   * entry appear only once the API says the feature is on for this user
   * (remote-rclone: GET /api/rclone/backends -> enabled). Drop the flag at GA.
   */
  rollout?: boolean;
}

export const API_HOST = 'https://api.dosya.dev';

/**
 * Zapier invite link, from `zapier-platform users:links`.
 *
 * The integration is private while it waits for Zapier's directory review, so
 * searching for dosya inside Zapier finds nothing and this link is the only
 * way in. It covers every pushed version and works on any Zapier plan.
 *
 * It is duplicated from src/lib/zapier-integration.ts on the marketing site,
 * which cannot be imported across the app seam. integrations.test.ts reads
 * that file and fails if the two ever disagree, because a stale invite link
 * is a dead end for anyone who follows it from here.
 */
export const ZAPIER_INVITE_URL =
  'https://zapier.com/developer/public-invite/247442/f692cdfd82a0f6db941dab2e3aa8f952/';

/**
 * The WordPress plugin's WordPress.org listing. Duplicated from
 * WORDPRESS_ORG_URL in src/lib/wordpress-integration.ts, which
 * integrations.test.ts compares, because a link that drifts is a 404 in the
 * middle of a setup.
 */
export const WORDPRESS_ORG_URL = 'https://wordpress.org/plugins/dosya-backup-restore-migration/';

/**
 * Store listings for the desktop app.
 *
 * Two details in the Mac App Store URL are load-bearing and are copied, with
 * the reasoning, from the marketing site's src/lib/store-links.ts: no locale
 * segment, so each visitor lands on their own storefront rather than the US
 * one, and mt=12, without which the same id resolves through the iOS
 * storefront where a Mac-only app reads as unavailable.
 *
 * integrations.test.ts compares these against that file, because this app
 * cannot import across the seam and a store link that drifts is a link into
 * someone else's error page.
 */
/**
 * The n8n community node (apps/n8n). Copied from the marketing site's
 * src/lib/n8n-integration.ts, which integrations.test.ts compares, because
 * the app cannot import across that seam. Flip N8N_NODE_PUBLISHED in both
 * once n8n-nodes-dosya is on npm: until then the page never tells anyone to
 * install a package that does not exist yet.
 */
export const N8N_NODE_PUBLISHED = true;
export const N8N_PACKAGE_NAME = 'n8n-nodes-dosya';
export const N8N_EXAMPLES_URL = 'https://github.com/dosya-dev/n8n-nodes-dosya/tree/main/examples';
/** The name the page gives the keys it creates, and how it finds them again. */
export const N8N_KEY_NAME = 'n8n';

/**
 * The Lightroom Classic plug-in (apps/lightroom). The Adobe Exchange listing is
 * the main install path; the marketing site also hosts the zip. Both are
 * duplicated from src/lib/lightroom-integration.ts, whose unit test checks
 * they match. The key prefix is how the page finds the keys the plug-in's
 * connect flow created.
 */
export const LIGHTROOM_EXCHANGE_URL = 'https://exchange.adobe.com/apps/cc/206096';
export const LIGHTROOM_PLUGIN_URL = 'https://dosya.dev/downloads/lightroom/dosya-lightroom.zip';
export const LIGHTROOM_KEY_PREFIX = 'Lightroom Classic:';

/**
 * The dosya community plugin for Obsidian (apps/obsidian). Copied from the
 * marketing site's src/lib/obsidian-integration.ts, which integrations.test.ts
 * compares, because the app cannot import across that seam. Flip
 * OBSIDIAN_PLUGIN_LISTED in both once the plugin is in Obsidian's Community
 * plugins: until then the page never tells anyone to install a plugin they
 * cannot find yet.
 */
export const OBSIDIAN_PLUGIN_LISTED = false;
export const OBSIDIAN_PLUGIN_ID = 'dosya';
export const OBSIDIAN_PLUGIN_URL = 'https://obsidian.md/plugins?id=dosya';
export const OBSIDIAN_REPO_URL = 'https://github.com/dosya-dev/obsidian-dosya';
/** The name the page gives the keys it creates, and how it finds them again. */
export const OBSIDIAN_KEY_NAME = 'Obsidian';

export const MAC_APP_STORE_URL = 'https://apps.apple.com/app/id6818700723?mt=12';
export const MS_STORE_URL = 'https://apps.microsoft.com/store/detail/9p1q4pm856st';
export const SNAP_STORE_URL = 'https://snapcraft.io/dosya';
export const S3_REGION = 'us-east-1';
export const WORKSPACE_PLACEHOLDER = 'ws_...';
export const EMAIL_PLACEHOLDER = 'you@example.com';

export const INTEGRATIONS: IntegrationMeta[] = [
  {
    slug: 'rclone',
    title: 'rclone',
    get description() { return t('common.description.copySyncAndMountYourFilesFromTheCommand'); },
    get tag() { return t('common.label.syncMount'); },
    icon: RefreshCw,
    iconSrc: '/rclone-color.svg',
    docsUrl: 'https://dosya.dev/developer/rclone/',
  },
  {
    slug: 'webdav',
    title: 'WebDAV',
    get description() { return t('common.description.mountYourWorkspaceAsANetworkDriveOnMacOS'); },
    get tag() { return t('common.label.mountAsDrive'); },
    icon: HardDrive,
    docsUrl: 'https://dosya.dev/developer/webdav/',
  },
  {
    slug: 'sftp',
    title: 'SFTP',
    get description() { return t('common.description.uploadAndManageFilesWithAnySFTPClientFileZilla'); },
    get tag() { return t('common.label.secureTransfer'); },
    icon: Server,
    docsUrl: 'https://dosya.dev/developer/sftp/',
  },
  {
    slug: 's3',
    title: 'S3',
    get description() { return t('common.description.pointAnyS3CompatibleToolOrSDKAtYour'); },
    get tag() { return t('common.label.s3API'); },
    icon: Cloud,
    docsUrl: 'https://dosya.dev/developer/s3/',
  },
  {
    slug: 'desktop',
    get title() { return t('common.heading.desktopApps'); },
    get description() { return t('common.description.downloadTheDesktopAppForMacosWindowsAndLinux'); },
    get tag() { return t('common.label.apps'); },
    icon: Monitor,
    docsUrl: 'https://dosya.dev/desktop/',
  },
  {
    slug: 'cli',
    get title() { return t('common.heading.cli'); },
    get description() { return t('common.description.scriptUploadsDownloadsAndFolderSyncFromYourTerminal'); },
    get tag() { return t('common.label.terminal'); },
    icon: Terminal,
    docsUrl: 'https://dosya.dev/developer/cli/',
  },
  {
    slug: 'rest-api',
    get title() { return t('common.heading.restAPI'); },
    get description() { return t('common.description.automateEverythingWithTheDosyaRESTAPIAndBearer'); },
    get tag() { return t('common.label.httpAPI'); },
    icon: Code2,
    docsUrl: 'https://dosya.dev/developer/api/',
  },
  {
    slug: 'extension',
    get title() { return t('common.heading.browserExtension'); },
    get description() { return t('common.description.rightClickAnyImageSelectionOrPageAndSaveItStraightInto'); },
    get tag() { return t('common.label.browser'); },
    icon: Puzzle,
    docsUrl: 'https://dosya.dev/browser-extension/',
  },
  {
    slug: 'zapier',
    title: 'Zapier',
    get description() { return t('common.description.connectDosyaToThousandsOfOtherAppsWithoutWritingCodeA'); },
    get tag() { return t('common.label.noCode'); },
    icon: Zap,
    iconSrc: '/zapier-color.svg',
    docsUrl: 'https://dosya.dev/integration/zapier/',
  },
  {
    slug: 'n8n',
    title: 'n8n',
    get description() { return t('common.description.saveFilesFromYourN8nWorkflowsIntoDosyaAndCreateFolders'); },
    get tag() { return t('common.label.automation'); },
    icon: Workflow,
    iconSrc: '/n8n-color.svg',
    docsUrl: 'https://dosya.dev/integration/n8n/',
  },
  {
    slug: 'lightroom',
    get title() { return t('common.heading.lightroomClassic'); },
    get description() { return t('common.description.publishAlbumsFromLightroomClassicAsClientGalleriesOnDosyaWith'); },
    get tag() { return t('common.label.photography'); },
    icon: Aperture,
    iconSrc: '/lightroom-color.svg',
    docsUrl: 'https://dosya.dev/integration/lightroom/',
  },
  {
    slug: 'obsidian',
    title: 'Obsidian',
    get description() { return t('common.description.syncYourObsidianVaultBetweenYourDevicesShareNotesAsLinks'); },
    get tag() { return t('common.label.notes'); },
    icon: NotebookPen,
    // Obsidian's own logo file (obsidian.md/images/obsidian-logo-gradient.svg),
    // unmodified: their brand rules forbid editing or recolouring it. Like
    // every logo here it sits beside the visible name, so it stays alt="".
    iconSrc: '/obsidian-color.svg',
    docsUrl: 'https://dosya.dev/integration/obsidian/',
  },
  {
    slug: 'wordpress',
    title: 'WordPress',
    get description() { return t('common.description.backUpYourWordpressSiteIntoDosyaWithTheFreePlugin'); },
    get tag() { return t('common.label.backups'); },
    icon: DatabaseBackup,
    // Not /wordpress-color.svg: the edge firewall blocks every root path
    // starting with /wordpress or /wp- (scanner traffic), and served our
    // 403 page in place of the icon.
    iconSrc: '/logo-wordpress.svg',
    docsUrl: 'https://dosya.dev/integration/wordpress/',
  },
  {
    // Not a connection: the "Backed up with dosya.dev" pill for sites that keep
    // their backups here. Placed after WordPress, where most of them come from.
    slug: 'badge',
    get title() { return t('integrations-badge.heading.websiteBadge'); },
    get description() { return t('integrations-badge.description.cardDescription'); },
    get tag() { return t('common.label.backups'); },
    icon: ShieldCheck,
    docsUrl: 'https://dosya.dev/brand/#badges',
  },
  {
    slug: 'google',
    title: 'Google Drive',
    get description() { return t('common.description.importFoldersAndFilesFromGoogleDriveWithYour'); },
    get tag() { return t('common.label.import'); },
    icon: HardDrive,
    iconSrc: '/google-color.svg',
  },
  {
    slug: 'google-takeout',
    title: 'Google Takeout',
    get description() { return t('integrations-takeout.description.cardDescription'); },
    get tag() { return t('common.label.import'); },
    icon: FileArchive,
    iconSrc: '/google-takeout-color.svg',
    docsUrl: 'https://dosya.dev/integration/google-takeout/',
  },
  {
    slug: 'onedrive',
    title: 'OneDrive',
    get description() { return t('common.description.importFoldersAndFilesFromOneDriveWithYourFolder'); },
    get tag() { return t('common.label.import'); },
    icon: HardDrive,
    iconSrc: '/onedrive-color.svg',
  },
  {
    slug: 'dropbox',
    title: 'Dropbox',
    get description() { return t('common.description.importFoldersAndFilesFromDropboxWithYourFolder'); },
    get tag() { return t('common.label.import'); },
    icon: HardDrive,
    iconSrc: '/dropbox-color.svg',
  },
  {
    slug: 'webhooks',
    get title() { return t('common.heading.webhooks'); },
    get description() { return t('common.description.getRealtimeHTTPNotificationsWhenFilesAreUploadedDeleted'); },
    get tag() { return t('common.label.events'); },
    icon: Webhook,
    docsUrl: 'https://dosya.dev/developer/api/#webhooks',
  },
  {
    slug: 'remote-download',
    get title() { return t('common.heading.remoteDownload'); },
    get description() { return t('common.description.pasteADirectFileLinkAndDosyaDownloadsIt'); },
    get tag() { return t('common.label.import'); },
    icon: CloudDownload,
  },
  {
    slug: 'remote-rclone',
    get title() { return t('profile.heading.importFromAnotherCloud'); },
    get description() { return t('profile.description.rcloneSectionBody'); },
    get tag() { return t('common.label.import'); },
    icon: FolderInput,
    iconSrc: '/rclone-color.svg',
    badge: Globe,
    docsUrl: 'https://dosya.dev/integration/cloud-import/',
  },
];

export function getIntegration(slug: string): IntegrationMeta | undefined {
  return INTEGRATIONS.find((i) => i.slug === slug);
}

// ---- rclone ----
// The dosya backend ships in official rclone from v1.76.0.
export const rcloneInstall = 'sudo -v ; curl https://rclone.org/install.sh | sudo bash';

export function rcloneConfig(ctx: IntegrationCtx): string {
  return [
    '[dosya]',
    'type = dosya',
    'api_key = dos_your_api_key',
    `workspace_id = ${ctx.workspaceId}`,
    `api_url = ${API_HOST}`,
  ].join('\n');
}

export const rcloneExamples = [
  'rclone copy ./local dosya:/backups',
  'rclone sync dosya:/photos ./photos',
  'rclone mount dosya: /mnt/dosya',
  'rclone ls dosya:',
].join('\n');

// ---- WebDAV ----
// Finder names the volume after the LAST path segment and ignores DAV
// displayname, so the workspace id identifies the mount and a trailing copy
// of the name supplies the caption. Emitted for everyone, not only when a
// name collides: a collision-conditional URL would break a mount that
// already worked the moment someone is added to a second workspace of the
// same name. The trailing segment is display-only, so renaming a workspace
// no longer breaks the mount either.
export function webdavUrl(ctx: IntegrationCtx): string {
  const label = ctx.workspaceName || ctx.workspaceId;
  return `${API_HOST}/webdav/mount/${ctx.workspaceId}/${encodeURIComponent(label)}/`;
}

export function webdavLinuxMount(ctx: IntegrationCtx): string {
  return `sudo mount -t davfs ${webdavUrl(ctx)} /mnt/dosya`;
}

export function webdavWindowsMount(ctx: IntegrationCtx): string {
  return `net use Z: ${webdavUrl(ctx)} /user:${ctx.email} dos_your_api_key`;
}

// ---- SFTP ----
export const SFTP_HOST = 'sftp.dosya.dev';
export const SFTP_PORT = 2222;

export function sftpConnect(ctx: IntegrationCtx): string {
  // Username is your dosya.dev email; SFTP prompts for the password (your API key).
  return `sftp -P ${SFTP_PORT} ${ctx.email}@${SFTP_HOST}`;
}

export function sftpConfig(ctx: IntegrationCtx): string {
  return [
    'Host dosya',
    `    HostName ${SFTP_HOST}`,
    `    Port ${SFTP_PORT}`,
    `    User ${ctx.email}`,
  ].join('\n');
}

// ---- S3 ----
export function s3Endpoint(): string {
  return `${API_HOST}/s3`;
}

/**
 * The S3 gateway's own host (apps/api/src/lib/s3/host-style.ts). restic,
 * Kopia, minio-go clients and NAS backup apps take a bare host and read the
 * first path segment as the bucket, so on s3Endpoint() they would see a bucket
 * named "s3". This host answers the same gateway without the /s3 prefix.
 */
export const S3_HOST_ENDPOINT = 'https://s3.dosya.dev';

/**
 * The workspace id as a bucket name that passes AWS bucket rules: lowercase,
 * with `ws-` in place of `ws_`. Apps such as Duplicati reject the canonical
 * mixed-case id; the S3 gateway maps this spelling back to the same workspace
 * (apps/api/src/lib/s3/bucket-alias.ts). Null for an id of any other shape.
 */
export function s3BucketAlias(workspaceId: string): string | null {
  if (!/^ws_[0-9A-Za-z]{21}$/.test(workspaceId)) return null;
  return `ws-${workspaceId.slice(3).toLowerCase()}`;
}

export function s3AwsConfig(): string {
  return [
    'aws configure set aws_access_key_id DOSYA_your_access_key',
    'aws configure set aws_secret_access_key your_secret_key',
  ].join('\n');
}

export function s3Examples(ctx: IntegrationCtx): string {
  return [
    `aws --endpoint-url ${s3Endpoint()} --region ${S3_REGION} \\`,
    `  s3 ls s3://${ctx.workspaceId}/`,
    `aws --endpoint-url ${s3Endpoint()} \\`,
    `  s3 cp ./file.txt s3://${ctx.workspaceId}/`,
  ].join('\n');
}

// ---- Desktop ----
export function desktopDownload(apiBase: string, platform: 'windows' | 'mac' | 'linux'): string {
  const base = apiBase || API_HOST;
  return `${base}/api/desktop/latest?platform=${platform}`;
}

// ---- CLI ----
export const cliInstall = `curl -fsSL ${API_HOST}/api/cli/install | sh`;
export const cliInstallWindows = `curl -fsSL -o dosya.exe ${API_HOST}/api/cli/latest?platform=windows`;

export const cliExamples = [
  'dosya auth login',
  'dosya upload ./report.pdf',
  'dosya ls',
  'dosya download report.pdf',
  'dosya share report.pdf',
  'dosya sync run',
].join('\n');

// ---- REST API ----
export function restExample(): string {
  return [
    `curl ${API_HOST}/api/me \\`,
    '  -H "Authorization: Bearer dos_your_api_key"', // gitleaks:allow (documentation placeholder, not a real token)
  ].join('\n');
}

// ---- Website badge ------------------------------------------------------------
// The files are made by scripts/gen-brand-assets.mjs and served from dosya.dev, so
// a badge already pasted into someone's footer picks up any later redraw. The
// web app keeps a copy under /badges/ for the preview only.
export type BadgeTheme = 'auto' | 'light' | 'dark';
export const BADGE_FILES = {
  light: 'backed-up-with.svg',
  dark: 'backed-up-with-dark.svg',
} as const;
export const BADGE_SIZE = { width: 213, height: 32 } as const;
const BADGE_BASE = 'https://dosya.dev/badges/';
// utm_source lets GA4 count visits that came through a badge.
export const BADGE_HREF = 'https://dosya.dev/?utm_source=backup-badge';
export const BADGE_ALT = 'Backed up with dosya.dev';

/** The HTML a site owner pastes into their footer. English on purpose: it is
 *  the badge's own wording, and the image itself is English. */
export function badgeSnippet(theme: BadgeTheme): string {
  const img = (file: string) =>
    `<img src="${BADGE_BASE}${file}" alt="${BADGE_ALT}" width="${BADGE_SIZE.width}" height="${BADGE_SIZE.height}">`;
  if (theme === 'auto') {
    return [
      `<a href="${BADGE_HREF}" title="${BADGE_ALT}">`,
      '  <picture>',
      `    <source srcset="${BADGE_BASE}${BADGE_FILES.dark}" media="(prefers-color-scheme: dark)">`,
      `    ${img(BADGE_FILES.light)}`,
      '  </picture>',
      '</a>',
    ].join('\n');
  }
  return [`<a href="${BADGE_HREF}" title="${BADGE_ALT}">`, `  ${img(BADGE_FILES[theme])}`, '</a>'].join('\n');
}
