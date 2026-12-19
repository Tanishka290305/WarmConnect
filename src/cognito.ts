const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID || '';
const region = import.meta.env.VITE_COGNITO_REGION || 'ap-south-1';

type CognitoResult = {
  AuthenticationResult?: {AccessToken: string; RefreshToken?: string; ExpiresIn: number};
  ChallengeName?: string;
  ChallengeParameters?: {USER_ID_FOR_SRP?: string; USERNAME?: string};
  Session?: string;
  UserConfirmed?: boolean;
};

// Public user-pool APIs. Credentials and verification codes go directly to Cognito.
export async function cognito(operation: string, parameters: Record<string, unknown>): Promise<CognitoResult> {
  if (!clientId) throw new Error('Email sign-in is unavailable until AWS hosting is configured.');
  let response: Response;
  try {
    response = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: {'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + operation},
      body: JSON.stringify({ClientId: clientId, ...parameters}),
    });
  } catch {
    throw new Error('Could not reach the sign-in service. Check your connection and try again.');
  }
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.message || 'Sign-in could not be completed. Please try again.');
    error.name = String(result.__type || '').split('#').pop() || 'CognitoError';
    if (['NotAuthorizedException', 'UserNotFoundException'].includes(error.name) && operation === 'InitiateAuth') {
      error.message = 'Check your email address and password and try again.';
    }
    throw error;
  }
  return result;
}
