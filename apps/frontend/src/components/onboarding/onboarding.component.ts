import { Component, inject, signal } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { Router } from "@angular/router";
import { UserService } from "../../services/user.service";

@Component({
  selector: "app-onboarding",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="min-h-screen flex items-center justify-center bg-[#201d24] text-white">
      <div class="max-w-md w-full space-y-8 p-8 bg-[#2a2730] rounded-xl shadow-2xl border border-gray-700">

        <!-- Header -->
        <div class="text-center">
          <h1 class="text-3xl font-extrabold text-purple-400">Cognitive Chat</h1>
          <p class="mt-2 text-sm text-gray-400">
            Welcome. Set up your account to get started.
          </p>
          <p class="mt-1 text-xs text-gray-500">by Tyko Tech</p>
        </div>

        <!-- Form -->
        <form (ngSubmit)="onSubmit()" class="mt-8 space-y-6">
          <!-- First Name -->
          <div>
            <label for="firstName" class="block text-sm font-medium text-gray-300 mb-1">
              First Name
            </label>
            <input
              id="firstName"
              type="text"
              [(ngModel)]="firstName"
              name="firstName"
              required
              class="w-full px-4 py-3 bg-[#1a1720] border border-gray-600 rounded-lg
                     text-white placeholder-gray-500
                     focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent"
              placeholder="Enter your first name"
            />
          </div>

          <!-- Last Name -->
          <div>
            <label for="lastName" class="block text-sm font-medium text-gray-300 mb-1">
              Last Name
            </label>
            <input
              id="lastName"
              type="text"
              [(ngModel)]="lastName"
              name="lastName"
              required
              class="w-full px-4 py-3 bg-[#1a1720] border border-gray-600 rounded-lg
                     text-white placeholder-gray-500
                     focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent"
              placeholder="Enter your last name"
            />
          </div>

          <!-- Email -->
          <div>
            <label for="email" class="block text-sm font-medium text-gray-300 mb-1">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              [(ngModel)]="email"
              name="email"
              required
              class="w-full px-4 py-3 bg-[#1a1720] border border-gray-600 rounded-lg
                     text-white placeholder-gray-500
                     focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-transparent"
              placeholder="you@example.com"
            />
          </div>

          <!-- Error -->
          @if (error()) {
            <div class="text-red-400 text-sm bg-red-900/20 p-3 rounded-lg">
              {{ error() }}
            </div>
          }

          <!-- Submit -->
          <button
            type="submit"
            [disabled]="isSubmitting()"
            class="w-full py-3 px-4 bg-purple-600 hover:bg-purple-700 disabled:bg-purple-800
                   disabled:cursor-not-allowed text-white font-medium rounded-lg
                   transition-colors duration-200
                   focus:outline-none focus:ring-2 focus:ring-purple-500 focus:ring-offset-2
                   focus:ring-offset-[#2a2730]"
          >
            {{ isSubmitting() ? 'Setting up...' : 'Get Started' }}
          </button>
        </form>
      </div>
    </div>
  `,
})
export class OnboardingComponent {
  private userService = inject(UserService);
  private router = inject(Router);

  firstName = "";
  lastName = "";
  email = "";
  error = signal<string | null>(null);
  isSubmitting = signal(false);

  async onSubmit(): Promise<void> {
    this.error.set(null);

    if (!this.firstName.trim() || !this.lastName.trim() || !this.email.trim()) {
      this.error.set("All fields are required.");
      return;
    }

    if (!this.email.includes("@")) {
      this.error.set("Please enter a valid email address.");
      return;
    }

    this.isSubmitting.set(true);

    try {
      await this.userService.register({
        firstName: this.firstName.trim(),
        lastName: this.lastName.trim(),
        email: this.email.trim(),
      });
      this.router.navigate(["/"]);
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : "Registration failed. Please try again.");
    } finally {
      this.isSubmitting.set(false);
    }
  }
}
