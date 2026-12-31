import { t } from '@/i18n';
import { browser } from 'wxt/browser';
import { redactSensitiveText } from '@/features/cloudBackup/pkce';
import { CloudBackupError } from '@/schemas/cloudBackup';

export interface IdentityBridge {
  getExtensionId(): string;
  hasIdentityPermission(): Promise<boolean>;
  requestIdentityPermission(): Promise<boolean>;
  getRedirectUrl(): string;
  launchWebAuthFlow(url: string): Promise<string>;
}

export function classifyIdentityError(error: unknown): CloudBackupError {
  if (error instanceof CloudBackupError) {
    return error;
  }
  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('did not approve') ||
    lower.includes('cancel') ||
    lower.includes('closed') ||
    lower.includes('aborted')
  ) {
    return new CloudBackupError({
      category: 'AUTH_CANCELLED',
      message: t('cloudBackup.msg.userCancelled'),
      cause: error,
    });
  }
  return new CloudBackupError({
    category: 'API_ERROR',
    message: t('cloudBackup.msg.authWindowIncomplete', [redactSensitiveText(rawMessage)]),
    cause: error,
  });
}

export function createChromeIdentityBridge(): IdentityBridge {
  return {
    getExtensionId(): string {
      try {
        return browser.runtime?.id ?? 'unknown-extension-id';
      } catch {
        return 'unknown-extension-id';
      }
    },

    async hasIdentityPermission(): Promise<boolean> {
      try {
        if (!browser.permissions?.contains) {
          return Boolean(browser.identity?.launchWebAuthFlow);
        }
        return await browser.permissions.contains({ permissions: ['identity'] });
      } catch {
        return false;
      }
    },

    async requestIdentityPermission(): Promise<boolean> {
      if (!browser.permissions?.request) {
        return Boolean(browser.identity?.launchWebAuthFlow);
      }
      return browser.permissions.request({ permissions: ['identity'] });
    },

    getRedirectUrl(): string {
      try {
        if (browser.identity?.getRedirectURL) {
          return browser.identity.getRedirectURL();
        }
      } catch {
        // Fallback to deterministic chromiumapp.org format before optional identity permission is granted
      }
      const extId = this.getExtensionId();
      return `https://${extId}.chromiumapp.org/`;
    },

    async launchWebAuthFlow(url: string): Promise<string> {
      if (!browser.identity?.launchWebAuthFlow) {
        throw new CloudBackupError({
          category: 'PERMISSION_DENIED',
          message: t('cloudBackup.msg.identityMissing'),
        });
      }
      const redirectUrl = await browser.identity.launchWebAuthFlow({
        url,
        interactive: true,
      });
      if (!redirectUrl) {
        throw new CloudBackupError({
          category: 'AUTH_CANCELLED',
          message: t('cloudBackup.msg.userCancelled'),
        });
      }
      return redirectUrl;
    },
  };
}
