import { computed, Injectable, signal } from "@angular/core";
import { Router } from "@angular/router";

export interface User {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  role: "admin";
  rateLimit?: { allowed: boolean; remaining: number };
}

@Injectable({ providedIn: "root" })
export class UserService {
  private readonly TOKEN_KEY = "session_token";
  private readonly USER_KEY = "user";
  private readonly API_BASE = "/api";

  currentUser = signal<User | null>(this.loadStoredUser());
  isAuthenticated = computed(() => !!this.currentUser());

  private loadStoredUser(): User | null {
    const stored = localStorage.getItem(this.USER_KEY);
    return stored ? JSON.parse(stored) : null;
  }

  async checkOnboardingStatus(): Promise<boolean> {
    try {
      const res = await fetch(`${this.API_BASE}/onboarding/status`);
      const data = await res.json();
      return data.onboarded;
    } catch {
      return false;
    }
  }

  async register(
    data: { firstName: string; lastName: string; email: string },
  ): Promise<void> {
    const res = await fetch(`${this.API_BASE}/onboarding`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || "Registration failed");
    }

    const result = await res.json();
    localStorage.setItem(this.TOKEN_KEY, result.token);
    localStorage.setItem(this.USER_KEY, JSON.stringify(result.user));
    this.currentUser.set(result.user);
  }

  async loadUser(): Promise<User | null> {
    const token = this.getToken();
    if (!token) {
      try {
        const res = await fetch(`${this.API_BASE}/onboarding/auto-login`, {
          method: "POST",
        });
        if (res.ok) {
          const result = await res.json();
          localStorage.setItem(this.TOKEN_KEY, result.token);
          localStorage.setItem(this.USER_KEY, JSON.stringify(result.user));
          this.currentUser.set(result.user);
          return result.user;
        }
      } catch {
        // Fallthrough
      }
      return null;
    }

    try {
      const res = await fetch(`${this.API_BASE}/user/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.ok) {
        const user = await res.json();
        this.currentUser.set(user);
        localStorage.setItem(this.USER_KEY, JSON.stringify(user));
        return user;
      }

      // Invalid token
      this.clearSession();
      return null;
    } catch {
      return this.currentUser();
    }
  }

  getToken(): string | null {
    return localStorage.getItem(this.TOKEN_KEY);
  }

  clearSession(): void {
    localStorage.removeItem(this.TOKEN_KEY);
    localStorage.removeItem(this.USER_KEY);
    this.currentUser.set(null);
  }

  handleAuthError(status: number): void {
    if (status === 401 || status === 403) {
      this.clearSession();
      // Redirect handled by guard or caller
      // For now just clear session is enough, the app will redirect on next nav
      // But we can force reload or navigate
      window.location.href = "/onboarding";
    }
  }
}
