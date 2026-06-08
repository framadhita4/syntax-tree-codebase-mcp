/// A user account with authentication details.
pub struct User {
    pub id: u64,
    pub name: String,
    email: String,
}

/// Errors that can occur during user operations.
pub enum UserError {
    NotFound,
    InvalidEmail(String),
    Unauthorized,
}

/// Operations that can be performed on a user store.
pub trait UserStore {
    fn get_user(&self, id: u64) -> Result<User, UserError>;
    fn create_user(&mut self, name: String, email: String) -> Result<User, UserError>;
}

/// Implementation of User methods.
impl User {
    /// Creates a new User with the given name and email.
    pub fn new(id: u64, name: String, email: String) -> Self {
        User { id, name, email }
    }

    /// Returns the user's email address.
    pub fn email(&self) -> &str {
        &self.email
    }
}

/// Type alias for a validated email address.
pub type ValidatedEmail = String;

/// Validates that an email address contains an @ symbol.
pub fn validate_email(email: &str) -> Result<ValidatedEmail, UserError> {
    if email.contains('@') {
        Ok(email.to_string())
    } else {
        Err(UserError::InvalidEmail(email.to_string()))
    }
}
