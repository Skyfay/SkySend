package app.skysend.pickfiles

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.ext.SdkExtensions
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.exception.toCodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

private const val REQUEST = 4271
private const val COPY_SIZE = 256 * 1024

class PickingException : CodedException("Another picker is open")

class ReleasedException : CodedException("The file is no longer selected")

class UnreadableException : CodedException("The file cannot be read")

class PickFilesModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private class Request(val kind: String, val limit: Int, val promise: Promise)

  /** The picker that is open. */
  private var request: Request? = null

  /** The chosen files until they are released. */
  private val items = ConcurrentHashMap<String, Uri>()

  override fun definition() = ModuleDefinition {
    Name("PickFiles")

    AsyncFunction("pick") { kind: String, limit: Int, promise: Promise ->
      if (request != null) throw PickingException()
      val intent = when (kind) {
        "photos" -> photosIntent(limit)
        "folder" -> Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
        else -> Intent(Intent.ACTION_OPEN_DOCUMENT)
          .addCategory(Intent.CATEGORY_OPENABLE)
          .setType("*/*")
          .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
      }
      request = Request(kind, limit, promise)
      try {
        appContext.throwingActivity.startActivityForResult(intent, REQUEST)
      } catch (e: Exception) {
        request = null
        throw e
      }
    }

    OnActivityResult { _, (code, result, intent) ->
      val current = request
      if (code != REQUEST || current == null) return@OnActivityResult
      request = null
      val uris = if (result == Activity.RESULT_OK) urisOf(intent) else emptyList()
      if (uris.isEmpty()) {
        current.promise.resolve(null)
        return@OnActivityResult
      }
      // A large folder takes a while to read.
      appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
        try {
          current.promise.resolve(
            if (current.kind == "folder") folderOf(uris.first(), current.limit)
            else answer(null, uris.map { hold(it, "") })
          )
        } catch (e: Exception) {
          current.promise.reject(e.toCodedException())
        }
      }
    }

    AsyncFunction("take") Coroutine { id: String ->
      withContext(Dispatchers.IO) { take(id) }
    }

    AsyncFunction("release") { ids: List<String> ->
      ids.forEach { items.remove(it) }
    }
  }

  private fun photosIntent(limit: Int): Intent {
    val request = PickVisualMediaRequest(PickVisualMedia.ImageAndVideo)
    if (limit == 1) return PickVisualMedia().createIntent(context, request)
    if (limit == 0) return PickMultipleVisualMedia().createIntent(context, request)
    // The system has a limit of its own, and its picker does not open with a higher one.
    val hasOwn = Build.VERSION.SDK_INT >= 33 ||
      (Build.VERSION.SDK_INT >= 30 && SdkExtensions.getExtensionVersion(Build.VERSION_CODES.R) >= 2)
    val most = if (hasOwn) MediaStore.getPickImagesMaxLimit() else Int.MAX_VALUE
    return PickMultipleVisualMedia(minOf(limit, most)).createIntent(context, request)
  }

  private fun urisOf(intent: Intent?): List<Uri> {
    val clip = intent?.clipData
    val uris =
      if (clip != null) (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
      else listOfNotNull(intent?.data)
    return uris.distinct().filter(::isForeign)
  }

  /** What only this app can read must not get into a link because another app named it. */
  private fun isForeign(uri: Uri): Boolean =
    uri.scheme == "content" &&
      uri.authority?.substringAfterLast('@')?.startsWith(context.packageName) == false

  private fun hold(uri: Uri, path: String): Map<String, Any> {
    val id = UUID.randomUUID().toString()
    items[id] = uri
    return mapOf("id" to id, "path" to path)
  }

  private fun answer(folder: String?, items: List<Map<String, Any>>, more: Boolean = false) =
    mapOf("folder" to folder, "items" to items, "more" to more)

  private fun folderOf(tree: Uri, limit: Int): Map<String, Any?> {
    val root = DocumentsContract.getTreeDocumentId(tree)
    val name = textOf(
      DocumentsContract.buildDocumentUriUsingTree(tree, root),
      Document.COLUMN_DISPLAY_NAME
    )
    val columns = arrayOf(
      Document.COLUMN_DOCUMENT_ID,
      Document.COLUMN_DISPLAY_NAME,
      Document.COLUMN_MIME_TYPE
    )
    val files = mutableListOf<Pair<Uri, String>>()
    val folders = ArrayDeque(listOf(root to ""))
    while (folders.isNotEmpty()) {
      val (folder, path) = folders.removeFirst()
      val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, folder)
      val cursor = context.contentResolver.query(children, columns, null, null, null)
        ?: throw UnreadableException()
      val inside = mutableListOf<Pair<Uri, String>>()
      cursor.use {
        while (it.moveToNext()) {
          val child = it.getString(0)
          // A slash in a name would make up a folder.
          val childName = (it.getString(1) ?: child).replace('/', '_')
          // Hidden, so nobody saw it when they chose the folder.
          if (childName.startsWith(".")) continue
          if (it.getString(2) == Document.MIME_TYPE_DIR) {
            folders.addLast(child to "$path$childName/")
          } else {
            if (limit > 0 && files.size + inside.size == limit) {
              return answer(name, emptyList(), more = true)
            }
            inside += DocumentsContract.buildDocumentUriUsingTree(tree, child) to "$path$childName"
          }
        }
      }
      files += inside.sortedBy { (_, path) -> path.lowercase() }
    }
    return answer(name, files.map { (uri, path) -> hold(uri, path) })
  }

  private fun textOf(uri: Uri, column: String): String? =
    context.contentResolver.query(uri, arrayOf(column), null, null, null)
      ?.use { if (it.moveToFirst()) it.getString(0) else null }

  private fun take(id: String): Map<String, Any> {
    val uri = items[id] ?: throw ReleasedException()
    val resolver = context.contentResolver
    val name = (textOf(uri, OpenableColumns.DISPLAY_NAME) ?: uri.lastPathSegment ?: id)
      .substringAfterLast('/')
    // The system tells by the ending how to read a video.
    val ending = name.substringAfterLast('.', "").filter { it.isLetterOrDigit() }.take(12)
    val folder = File(context.cacheDir, "picked").apply { mkdirs() }
    val target = File(folder, if (ending.isEmpty()) id else "$id.$ending")
    try {
      (resolver.openInputStream(uri) ?: throw UnreadableException()).use { input ->
        target.outputStream().use { output ->
          val buffer = ByteArray(COPY_SIZE)
          while (true) {
            if (!items.containsKey(id)) throw ReleasedException()
            val read = input.read(buffer)
            if (read < 0) break
            output.write(buffer, 0, read)
          }
        }
      }
    } catch (e: Exception) {
      target.delete()
      throw e
    }
    return mapOf(
      "uri" to Uri.fromFile(target).toString(),
      "name" to name,
      "image" to (resolver.getType(uri)?.startsWith("image/") == true)
    )
  }
}
