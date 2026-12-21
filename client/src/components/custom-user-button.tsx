"use client";
import { signOutWithReminders } from "@/features/workouts/utils/workout-reminders";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { LogOut, Sun, Moon, Settings } from "lucide-react";
import { Link } from "@tanstack/react-router";
import React from "react";
import { useTheme } from "@/components/theme-provider";
import type { ApplicationUser } from "@/lib/application-user";

// Simple Typography component since we don't have one from shadcn
const Typography: React.FC<{
  children: React.ReactNode;
  className?: string;
  variant?: "secondary";
}> = ({ children, className = "", variant }) => {
  const baseClasses = "text-sm";
  const variantClasses = variant === "secondary" ? "text-gray-500" : "";

  return (
    <span className={`${baseClasses} ${variantClasses} ${className}`}>
      {children}
    </span>
  );
};

export function CustomUserButton({ user }: { user: ApplicationUser }) {
  const { theme, setTheme } = useTheme();

  const iconProps = { size: 16 };

  // Function to toggle theme
  const toggleTheme = () => {
    setTheme(theme === "light" ? "dark" : "light");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
        {/* Button shows only the avatar; its name comes from this text. */}
        <span className="sr-only">Open account menu</span>
        <Avatar className="h-8.5 w-8.5">
          {user.profileImageUrl && (
            <AvatarImage
              src={user.profileImageUrl}
              alt={user.displayName || "User"}
            />
          )}
          {/* Initials are decoration; the name is the sr-only text above. */}
          <AvatarFallback aria-hidden="true">
            {user.displayName
              ?.split(" ")
              .map((name) => name.charAt(0))
              .join("")
              .toUpperCase() || "U"}
          </AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          <div className="flex items-center gap-3">
            <Avatar className="h-8 w-8">
              {user.profileImageUrl && (
                <AvatarImage
                  src={user.profileImageUrl}
                  alt={user.displayName || "User"}
                />
              )}
              <AvatarFallback>
                {user.displayName
                  ?.split(" ")
                  .map((name) => name.charAt(0))
                  .join("")
                  .toUpperCase() || "U"}
              </AvatarFallback>
            </Avatar>
            <div className="flex flex-col">
              <Typography className="max-w-40 truncate">
                {user.displayName}
              </Typography>
              <Typography
                variant="secondary"
                className="max-w-40 truncate"
              >
                {user.primaryEmail}
              </Typography>
            </div>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />

        {/* Theme Toggle */}
        <DropdownMenuItem onClick={toggleTheme}>
          <div className="flex gap-2 items-center">
            {theme === "light" ? (
              <Moon {...iconProps} />
            ) : (
              <Sun {...iconProps} />
            )}
            <Typography>{theme === "light" ? "Dark" : "Light"}</Typography>
          </div>
        </DropdownMenuItem>

        <DropdownMenuItem asChild>
          <Link
            to="/settings"
            className="flex gap-2 items-center"
          >
            <Settings {...iconProps} />
            <Typography>Settings</Typography>
          </Link>
        </DropdownMenuItem>

        {/* Sign Out */}
        <DropdownMenuItem onClick={() => signOutWithReminders(user)}>
          <div className="flex gap-2 items-center">
            <LogOut {...iconProps} />
            <Typography>
              {user.localDev ? "Exit local E2E session" : "Sign out"}
            </Typography>
          </div>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
