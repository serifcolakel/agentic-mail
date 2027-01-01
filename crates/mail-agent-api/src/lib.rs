use std::collections::HashMap;
use std::sync::Arc;

use async_trait::async_trait;
use mail_core::{MailResult, MessageDetail};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Configuration for the Phase 2 Agentic Auto-Reply System Prompt & Guardrails.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemPromptConfig {
    pub enabled: bool,
    pub persona: String,
    pub tone: String,
    pub system_prompt: String,
    pub auto_send: bool,
    pub require_approval_for_external: bool,
    pub max_tokens: u32,
    #[serde(default)]
    pub agent_id: Option<String>,
    #[serde(default = "default_permission_policy")]
    pub permission_policy: String,
}

fn default_permission_policy() -> String {
    "ask".into()
}

impl Default for SystemPromptConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            persona: "Executive Assistant".into(),
            tone: "Concise, polite, and accurate".into(),
            system_prompt: "You are an email assistant. Draft accurate replies using only verified context and available skills/tools.".into(),
            auto_send: false,
            require_approval_for_external: true,
            max_tokens: 800,
            agent_id: None,
            permission_policy: "ask".into(),
        }
    }
}

/// Context passed into the Phase 2 Agentic Harness when a new email arrives.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentContext {
    pub account_id: String,
    pub account_email: String,
    pub incoming_message: MessageDetail,
    pub prompt_config: SystemPromptConfig,
}

/// Output produced by the Agentic Harness.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "decision", rename_all = "snake_case")]
pub enum AgentDecision {
    Ignore {
        reason: String,
    },
    CreateDraft {
        subject: String,
        body_text: String,
        confidence: f32,
        #[serde(default)]
        draft_id: Option<String>,
    },
    AutoReply {
        subject: String,
        body_text: String,
        confidence: f32,
    },
}

/// A modular skill loaded into the agentic harness (Phase 2).
#[async_trait]
pub trait AgentSkill: Send + Sync {
    fn id(&self) -> &str;
    fn name(&self) -> &str;
    fn description(&self) -> &str;
    fn instructions(&self) -> &str;
    async fn should_activate(&self, ctx: &AgentContext) -> bool;
}

/// A tool executable by the agentic harness (Phase 2).
#[async_trait]
pub trait AgentTool: Send + Sync {
    fn name(&self) -> &str;
    fn description(&self) -> &str;
    fn parameters_schema(&self) -> Value;
    async fn execute(&self, args: Value, ctx: &AgentContext) -> MailResult<Value>;
}

/// Primary trait for Phase 2 Auto-Reply Agentic Harness implementations.
#[async_trait]
pub trait AutoReplyHarness: Send + Sync {
    async fn evaluate(&self, ctx: &AgentContext) -> MailResult<AgentDecision>;
}

/// Registry holding skills, tools, and system prompt config for Phase 2.
pub struct HarnessRegistry {
    pub config: SystemPromptConfig,
    skills: HashMap<String, Arc<dyn AgentSkill>>,
    tools: HashMap<String, Arc<dyn AgentTool>>,
}

impl HarnessRegistry {
    pub fn new(config: SystemPromptConfig) -> Self {
        Self {
            config,
            skills: HashMap::new(),
            tools: HashMap::new(),
        }
    }

    pub fn register_skill(&mut self, skill: Arc<dyn AgentSkill>) {
        self.skills.insert(skill.id().to_string(), skill);
    }

    pub fn register_tool(&mut self, tool: Arc<dyn AgentTool>) {
        self.tools.insert(tool.name().to_string(), tool);
    }

    pub fn list_skills(&self) -> Vec<(&str, &str, &str)> {
        self.skills
            .values()
            .map(|s| (s.id(), s.name(), s.description()))
            .collect()
    }

    pub fn list_tools(&self) -> Vec<(&str, &str)> {
        self.tools
            .values()
            .map(|t| (t.name(), t.description()))
            .collect()
    }
}

/// Default Phase 1 placeholder harness that safely ignores messages until Phase 2 AI model is connected.
pub struct NoopAutoReplyHarness;

#[async_trait]
impl AutoReplyHarness for NoopAutoReplyHarness {
    async fn evaluate(&self, _ctx: &AgentContext) -> MailResult<AgentDecision> {
        Ok(AgentDecision::Ignore {
            reason: "Agentic auto-reply harness is in standby (Phase 1).".into(),
        })
    }
}
