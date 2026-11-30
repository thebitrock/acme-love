/**
 * ACME Love Library - Core Exports
 *
 * Modern RFC 8555 compliant ACME client library
 */

// Core ACME client
export { AcmeClient, type AcmeClientOptions } from './core/acme-client.js';
export { shouldRenew } from './core/renewal-info.js';
export { certificateId } from './crypto/renewal-info.js';
export type { AcmeRenewalInfo } from './types/renewal-info.js';
export {
  AcmeAccount,
  type AcmeAccountOptions,
  type AcmeAccountRegistrationPayload,
  type AccountKeys,
  type ExternalAccountBinding,
  type RateLimitRetryOptions,
  type ChallengePreparation,
  type ObtainCertificateChallenge,
  type ObtainCertificateOptions,
  type ObtainCertificateResult,
} from './core/acme-account.js';

// Internal sub-modules (advanced usage)
export { AcmeRequestSigner, type SignedPostOptions } from './core/acme-request-signer.js';
export type {
  WaitOrderOptions,
  CreateOrderOptions,
  DownloadCertificateOptions,
} from './core/acme-order-manager.js';
export type {
  SolveChallengeOptions,
  SolveDns01Options,
  SolveHttp01Options,
  SolveTlsAlpn01Options,
  SolveDnsPersist01Options,
  SolveCustomChallengeOptions,
} from './core/acme-challenge-solver.js';

// Error handling
export {
  AcmeError,
  AccountDoesNotExistError,
  AlreadyRevokedError,
  BadCSRError,
  BadNonceError,
  BadPublicKeyError,
  BadRevocationReasonError,
  AlreadyReplacedError,
  InvalidProfileError,
  BadSignatureAlgorithmError,
  CAAError,
  CompoundError,
  ConnectionError,
  DNSError,
  ExternalAccountRequiredError,
  IncorrectResponseError,
  InvalidContactError,
  MalformedError,
  OrderNotReadyError,
  RateLimitedError,
  RejectedIdentifierError,
  ServerInternalError,
  ServerMaintenanceError,
  TLSError,
  UnauthorizedError,
  UnsupportedContactError,
  UnsupportedIdentifierError,
  UserActionRequiredError,
} from './errors/acme-server-errors.js';

export { createErrorFromProblem } from './errors/factory.js';
export { ACME_ERROR, type AcmeErrorType } from './errors/codes.js';

// Typed ACME operation errors
export {
  AcmeOperationError,
  AuthorizationError,
  ChallengeError,
  OrderError,
  AccountError,
  NonceError,
  DirectoryError,
  RenewalInfoError,
  TransportError,
  isAuthorizationError,
  isChallengeError,
  isOrderError,
  isAccountError,
  isNonceError,
  isDirectoryError,
  isRenewalInfoError,
  isTransportError,
  isAcmeOperationError,
  type AcmeOperationErrorType,
} from './errors/acme-operation-errors.js';

// Types
export type { AcmeDirectory, AcmeDirectoryMeta } from './types/directory.js';
export type { AcmeAccountObject } from './types/account.js';
export type {
  AcmeProblem,
  AcmeOrder,
  AcmeOrderStatus,
  AcmeChallenge,
  AcmeChallengeStatus,
  AcmeChallengeType,
  AcmeAuthorization,
  AcmeAuthorizationStatus,
  AcmeIdentifier,
} from './types/order.js';

// Managers
export {
  NonceManager,
  type NonceManagerOptions,
  type NonceOptions,
  type FetchLike,
} from './managers/nonce-manager.js';

// Challenge validators
export {
  normalizeTxtFragments,
  isValidAcmeChallengeToken,
  canDecodeTo32Bytes,
  validateAcmeTxtSet,
  resolveAndValidateAcmeTxtAuthoritative,
  resolveAndValidateAcmeTxt,
  findZoneWithNs,
  resolveNsToIPs,
  validateHttp01Challenge,
  validateHttp01ChallengeByUrl,
  type AcmeDnsValidationResult,
  type AuthoritativeOptions,
  type AcmeHttpValidationResult,
  type AcmeHttpValidationOptions,
} from './challenges/index.js';

// Transport layer
export type { AcmeHttpClientOptions } from './transport/http-client.js';
export type { AcmeResponse, FlattenedJws } from './types/response.js';
export { withRetry, type RetryConfig } from './transport/retry.js';

// Cryptographic operations
export {
  generateKeyPair,
  createAcmeCsr,
  exportPrivateKeyPem,
  createTlsAlpn01Certificate,
  ACME_IDENTIFIER_OID,
  type TlsAlpn01Certificate,
  inspectCertificate,
  splitPemChain,
  type CertificateInfo,
  type AcmeEcAlgorithm,
  type AcmeRsaAlgorithm,
  type AcmeCertificateAlgorithm,
  type AcmeCryptoKeyPair,
  type CreateCsrResult,
} from './crypto/index.js';

// Constants
export { REVOCATION_REASON, type RevocationReasonValue } from './constants/status.js';

// Utils
export { pemToBase64Url } from './utils/index.js';
export { getPackageInfo, type PackageInfo } from './utils/user-agent.js';

// Branded types for compile-time safety
export type {
  AccountUrl,
  Nonce,
  Base64UrlString,
  PemString,
  ChallengeToken,
  DirectoryUrl,
} from './types/branded.js';
export {
  asAccountUrl,
  asNonce,
  asBase64Url,
  asPem,
  asChallengeToken,
  asDirectoryUrl,
} from './types/branded.js';
