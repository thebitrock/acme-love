#!/usr/bin/env node

import { testAccountManager } from './account-manager.js';

async function main() {
  const command = process.argv[2];
  const arg = process.argv[3];

  switch (command) {
    case 'list': {
      const accounts = await testAccountManager.listAccounts();
      console.log('📋 Test Accounts:');
      if (accounts.length === 0) {
        console.log('   No accounts found');
      } else {
        for (const accountId of accounts) {
          const account = await testAccountManager.loadAccount(accountId);
          const kidDisplay = account?.kid
            ? `kid: ${account.kid.substring(0, 50)}...`
            : 'not registered';
          console.log(`   ${accountId} (${account?.email || 'unknown'}) - ${kidDisplay}`);
        }
      }
      break;
    }

    case 'create':
      if (!arg) {
        console.error('❌ Usage: npm run accounts create <account-id>');
        process.exit(1);
      }
      try {
        await testAccountManager.getOrCreateAccountKeys(arg);
        console.log(`✅ Account ${arg} created/loaded successfully`);
      } catch (error) {
        console.error(`❌ Failed to create account ${arg}:`, error);
        process.exit(1);
      }
      break;

    case 'delete':
      if (!arg) {
        console.error('❌ Usage: npm run accounts delete <account-id>');
        process.exit(1);
      }
      await testAccountManager.deleteAccount(arg);
      console.log(`✅ Account ${arg} deleted`);
      break;

    case 'cleanup': {
      const hours = arg ? parseInt(arg) : 168; // 7 days default
      console.log(`🧹 Cleaning up accounts older than ${hours} hours...`);
      await testAccountManager.cleanupOldAccounts(hours);
      break;
    }

    default:
      console.log('🔧 Test Account Manager');
      console.log('');
      console.log('Usage:');
      console.log('  npm run accounts list                    - List all test accounts');
      console.log('  npm run accounts create <account-id>     - Create/load account');
      console.log('  npm run accounts delete <account-id>     - Delete account');
      console.log(
        '  npm run accounts cleanup [hours]        - Delete old accounts (default: 168h)',
      );
      console.log('');
      console.log('Examples:');
      console.log('  npm run accounts create my-test-account');
      console.log('  npm run accounts cleanup 24');
      break;
  }
}

main().catch((error) => {
  console.error('❌ Error:', error);
  process.exit(1);
});
