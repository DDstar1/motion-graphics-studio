"use client";

import { UserVoices } from "./user-voices";

export function VoicesView() {
  return (
    <>
      <div className="library-heading">
        <div>
          <span className="eyebrow">YOUR PRIVATE CAST</span>
          <h1>Your voices.</h1>
          <p>Create, preview, and manage voices for your characters.</p>
        </div>
      </div>
      <UserVoices />
    </>
  );
}
