
let cachedToken: string | null = null;
let tokenExpiry = 0;

function btoaUrl(str: string): string {
    return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function getGoogleAccessToken(serviceAccountJson: string): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (cachedToken && now < tokenExpiry - 60) {
        return cachedToken;
    }

    let serviceAccount: { client_email: string; private_key: string };
    try {
        serviceAccount = JSON.parse(serviceAccountJson);
    } catch {
        throw new Error("Invalid Google Service Account JSON");
    }

    const header = { alg: "RS256", typ: "JWT" };
    const claim = {
        iss: serviceAccount.client_email,
        scope: "https://www.googleapis.com/auth/cloud-platform",
        aud: "https://oauth2.googleapis.com/token",
        exp: now + 3600,
        iat: now
    };

    const encodedHeader = btoaUrl(JSON.stringify(header));
    const encodedClaim = btoaUrl(JSON.stringify(claim));
    const data = new TextEncoder().encode(`${encodedHeader}.${encodedClaim}`);

    // Parse Private Key (PEM)
    const pem = serviceAccount.private_key;
    const pemHeader = "-----BEGIN PRIVATE KEY-----";
    const pemFooter = "-----END PRIVATE KEY-----";
    const pemContents = pem.substring(
        pem.indexOf(pemHeader) + pemHeader.length,
        pem.indexOf(pemFooter)
    ).replace(/\s/g, "");
    
    const binaryKey = Uint8Array.from(atob(pemContents), c => c.charCodeAt(0));
    
    const key = await crypto.subtle.importKey(
        "pkcs8",
        binaryKey,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"]
    );
    
    const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        key,
        data
    );
    
    const jwt = `${encodedHeader}.${encodedClaim}.${btoaUrl(String.fromCharCode(...new Uint8Array(signature)))}`;

    // Exchange JWT for Access Token
    const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            assertion: jwt
        })
    });

    if (!response.ok) {
        const err = await response.text();
        throw new Error(`Failed to get Google Access Token: ${err}`);
    }

    const tokenData = await response.json();
    cachedToken = tokenData.access_token;
    tokenExpiry = now + tokenData.expires_in;

    return cachedToken!;
}
