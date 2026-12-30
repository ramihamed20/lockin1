package ly.lockin.app.plugins

import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Native Android Credential Manager integration for Google Sign-In.
 *
 * Returns a Google OIDC ID token (`idToken`) directly to the bundled Lock-in
 * frontend, which exchanges it via `POST /api/v1/auth/mobile/google` for a
 * Lock-in `AccountSession` + Bearer token pair.
 */
@CapacitorPlugin(name = "LockinAuth")
class LockinAuthPlugin : Plugin() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    @PluginMethod
    fun signInWithGoogle(call: PluginCall) {
        val serverClientId = call.getString("serverClientId")?.trim().orEmpty()
        if (serverClientId.isEmpty()) {
            call.reject("Google serverClientId is required.")
            return
        }
        val currentActivity = activity
        if (currentActivity == null) {
            call.reject("Activity unavailable for Google Sign-In.")
            return
        }

        val googleIdOption = GetGoogleIdOption.Builder()
            .setServerClientId(serverClientId)
            .setFilterByAuthorizedAccounts(false)
            .setAutoSelectEnabled(false)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        val credentialManager = CredentialManager.create(currentActivity)
        scope.launch {
            try {
                val result = credentialManager.getCredential(
                    context = currentActivity,
                    request = request,
                )
                val credential = result.credential
                if (
                    credential is CustomCredential &&
                    credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                ) {
                    val googleCred = GoogleIdTokenCredential.createFrom(credential.data)
                    val payload = JSObject().apply {
                        put("idToken", googleCred.idToken)
                        put("email", googleCred.id)
                        put("displayName", googleCred.displayName ?: "")
                    }
                    call.resolve(payload)
                } else {
                    call.reject("Unexpected credential type returned by Android Credential Manager.")
                }
            } catch (_: GetCredentialCancellationException) {
                call.reject("Google Sign-In was cancelled.", "cancelled")
            } catch (ex: GetCredentialException) {
                call.reject(ex.errorMessage?.toString() ?: "Google Sign-In failed.", ex)
            } catch (ex: Exception) {
                call.reject("Google Sign-In failed.", ex)
            }
        }
    }

    override fun handleOnDestroy() {
        scope.cancel()
        super.handleOnDestroy()
    }
}
