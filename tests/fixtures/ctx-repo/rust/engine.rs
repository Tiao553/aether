pub enum EngineState {
    Idle,
    Running,
    Stopped,
}

pub trait Executor {
    fn execute(&self, input: i32) -> i32;
}

pub struct Engine {
    pub factor: i32,
    pub state: EngineState,
}

impl Engine {
    pub fn run(&self, value: i32) -> i32 {
        value * self.factor
    }

    pub fn is_active(&self) -> bool {
        matches!(self.state, EngineState::Running)
    }
}

pub fn calculate_total(values: &[i32]) -> i32 {
    values.iter().copied().sum()
}
