import "server-only";
import type OpenAI from "openai";

// Generated from skills/elevenlabs-audio/openai-publication.json. IDs are not secrets.
export const publishedElevenSkill = {
  "id": "skill_6ae60e33841481989b9d4c719ef587850571ecbc9ba0a5fd",
  "version": "2",
  "contentHash": "3431df55cd61636122947cd7e2532c245d240fd51a09493c8a89ba62c4994579"
} as const;

export function elevenSkillPin() {
  const id = process.env.OPENAI_ELEVENLABS_SKILL_ID?.trim() || publishedElevenSkill.id;
  const version = process.env.OPENAI_ELEVENLABS_SKILL_VERSION?.trim() || publishedElevenSkill.version;
  if (!/^skill_[A-Za-z0-9]+$/.test(id) || !/^[1-9][0-9]*$/.test(version))
    throw new Error("The ElevenLabs skill must use a valid ID and a pinned positive integer version.");
  return { id, version };
}

export function elevenSkillTool(): OpenAI.Responses.Tool {
  const skill = elevenSkillPin();
  return { type: "shell", environment: { type: "container_auto", network_policy: { type: "disabled" },
    skills: [{ type: "skill_reference", skill_id: skill.id, version: skill.version }] } };
}
